import type { FileContent } from '../../shared/types';
import { dirname, resolvePath } from '../../vfs/paths';
import { FsError, type ProjectFs } from '../../vfs/types';
import { join } from '../bytes';
import { SequenceFilter } from '../filter';
import type { TerminalHost } from '../types';
import { textWidth } from '../unicode';
import { adviceFor, closest } from './commands/advice';
import { FILE_COMMANDS } from './commands/files';
import { ALIASES, runtimeCommands, scriptsOf } from './commands/runtimes';
import { commandForFile, SHELL_COMMANDS } from './commands/shell';
import { TEXT_COMMANDS } from './commands/text';
import { CommandError, type Command, type CommandIo, type ProgramCall, type ShellContext } from './commands/types';
import { commonStart, complete, quoteWord } from './complete';
import { LineEditor } from './editor';
import { expandWord } from './expand';
import { formatDiagnostics, inColumns, plural } from './format';
import { History, type HistoryStorage } from './history';
import { InputLine } from './input-line';
import { readInput, type Input } from './keys';
import { blue, bold, cyan, quiet, red, yellow } from './paint';
import { parse, ShellSyntaxError, type Redirect, type SimpleCommand } from './parse';
import { ProgramJob } from './program';
import { settledColumn, type Screen } from './screen';

export interface ShellOptions {
  host: TerminalHost;
  screen: Screen;
  storage: HistoryStorage | null;
  onBusy(busy: boolean): void;
}

const INTERRUPTED = 130;
const NOT_FOUND = 127;
/** Printing more than this only fills memory. Nobody reads it. */
const MAX_PRINTED = 2_000_000;
const ENTER = '\r\n';

/** Collects what goes into a file or into the next command. */
class Collector {
  readonly #parts: FileContent[] = [];

  add(content: FileContent): void {
    this.#parts.push(content);
  }

  get content(): FileContent {
    if (this.#parts.every((part) => typeof part === 'string')) return this.#parts.join('');
    const encoder = new TextEncoder();
    return join(this.#parts.map((part) => (typeof part === 'string' ? encoder.encode(part) : part)));
  }
}

/** Where one of the two output streams goes. Null is the screen. */
type Sink = Collector | null;

/**
 * The shell: reads commands, runs them on the project's files and shows the
 * prompt again. It draws on a Screen and doesn't know xterm.
 */
export class Shell implements ShellContext {
  readonly host: TerminalHost;
  readonly fs: ProjectFs;
  readonly history: History;

  readonly #screen: Screen;
  readonly #setBusy: (busy: boolean) => void;
  readonly #line: InputLine;
  readonly #filter = new SequenceFilter();
  #cwd = '/';
  #previous = '/';
  #exitCode = 0;
  #busy = false;
  #job: ProgramJob | null = null;
  #abort = new AbortController();
  /** Resolves as soon as the prompt is there again. */
  #idle: Promise<void>;
  #queue: Promise<unknown> = Promise.resolve();
  #notices: string[] = [];
  #printed = 0;
  #disposed = false;

  constructor({ host, screen, storage, onBusy }: ShellOptions) {
    this.host = host;
    this.fs = host.fs;
    this.#screen = screen;
    this.#setBusy = onBusy;
    this.history = new History(host.fs.projectId, storage);
    this.#line = new InputLine(screen, new LineEditor(this.history));
    const name = this.#filter.push(host.projectName);
    screen.write(`${quiet('This terminal works on the files of ')}${name}${quiet('. Type ')}${cyan('help')}${quiet(' to see what it can do.')}${ENTER}`);
    this.#idle = this.#showPrompt();
  }

  get busy(): boolean {
    return this.#busy;
  }

  get cwd(): string {
    // The folder may have been deleted or renamed in the meantime.
    while (this.#cwd !== '/' && this.fs.stat(this.#cwd)?.kind !== 'dir') this.#cwd = dirname(this.#cwd);
    return this.#cwd;
  }

  changeDirectory(path: string): void {
    this.#previous = this.cwd;
    this.#cwd = path;
  }

  previousDirectory(): string {
    return this.fs.stat(this.#previous)?.kind === 'dir' ? this.#previous : '/';
  }

  commands(): Command[] {
    // Languages first: a runtime may bring a command that has the same name as one of ours.
    const all = [...runtimeCommands(this.host.runtimes.descriptors()), ...SHELL_COMMANDS, ...FILE_COMMANDS, ...TEXT_COMMANDS];
    return all.filter((command, index) => all.findIndex((other) => other.name === command.name) === index);
  }

  /** Types a command and runs it. Commands wait for each other. */
  execute(line: string): Promise<number> {
    const result = this.#queue.then(async () => {
      await this.#idle;
      if (this.#disposed) return INTERRUPTED;
      const { editor } = this.#line;
      const draft = editor.search ? '' : editor.text;
      editor.reset();
      editor.replace(line);
      this.#line.update();
      const exitCode = await this.#submit();
      // Whatever someone was typing comes back.
      if (draft && editor.text === '') {
        editor.insert(draft);
        this.#line.update();
      }
      return exitCode;
    });
    this.#queue = result.catch(() => undefined);
    return result;
  }

  /** Ends whatever is running. At the prompt it gives up the line. */
  interrupt(): void {
    if (this.#job) this.#job.stop();
    else if (this.#busy) this.#abort.abort();
    else this.#cancelLine();
  }

  input(data: string): void {
    for (const input of readInput(data)) {
      if (input.type === 'key' && input.key === 'ctrl+c' && this.#busy) {
        if (this.#job) this.#job.interrupt();
        else this.#abort.abort();
      } else if (this.#job) {
        this.#job.key(input);
      } else if (this.#busy) {
        // Typed ahead: it belongs to the prompt that is about to come.
        this.#idle = this.#idle.then(() => this.#key(input));
      } else {
        this.#key(input);
      }
    }
  }

  clear(): void {
    const visible = this.#line.visible;
    if (visible) this.#line.hide();
    this.#screen.write('\u001b[H\u001b[2J\u001b[3J');
    if (visible) this.#line.show(this.#prompt());
  }

  /** Takes the prompt away while the screen changes, and draws it for the new width. */
  resize(apply: () => void): void {
    if (this.#job) return this.#job.resize(apply);
    const visible = this.#line.visible;
    this.#line.hide();
    apply();
    if (visible) this.#line.show(this.#prompt());
  }

  dispose(): void {
    this.#disposed = true;
    this.#abort.abort();
    this.#job?.stop();
  }

  /* --------------------------------------------------------- Prompt ------ */

  #prompt(): string {
    const { cwd } = this;
    // The end of a long path says more than its start.
    const room = Math.max(8, Math.floor(this.#screen.columns / 2));
    let shown = cwd;
    while (textWidth(shown) > room && shown.includes('/', 2)) shown = `…${shown.slice(shown.indexOf('/', 2))}`;
    return `${blue(shown)} ${yellow('❯')} `;
  }

  async #showPrompt(): Promise<void> {
    if ((await settledColumn(this.#screen)) > 0) this.#screen.write(ENTER);
    for (const notice of this.#notices.splice(0)) this.#screen.write(notice);
    this.#busy = false;
    this.#line.show(this.#prompt());
  }

  /** Something that is ready later than the program it belongs to. */
  #notify(text: string): void {
    if (this.#disposed) return;
    if (this.#busy) {
      this.#notices.push(text);
      return;
    }
    this.#line.hide();
    this.#screen.write(text);
    this.#line.show(this.#prompt());
  }

  #key(input: Input): void {
    const { editor } = this.#line;
    switch (editor.handle(input)) {
      case 'submit':
        void this.#submit();
        return;
      case 'changed':
        return this.#line.update();
      case 'cancel':
        return this.#cancelLine();
      case 'clear':
        return this.clear();
      case 'complete':
        return this.#complete();
    }
  }

  #cancelLine(): void {
    const { editor } = this.#line;
    if (editor.search) editor.search = null;
    editor.cursor = editor.text.length;
    this.#line.finish(quiet('^C'));
    editor.reset();
    this.#line.show(this.#prompt());
  }

  #complete(): void {
    const { editor } = this.#line;
    const completion = complete(editor.text, editor.cursor, this.fs, this.cwd, this.commands());
    const { candidates, quote, start, end } = completion;
    if (candidates.length === 0) return;
    const [only] = candidates;
    const single = candidates.length === 1;
    const word = single ? `${only!.word}${only!.isFolder ? '/' : ''}` : commonStart(completion);
    if (single || word !== completion.word) {
      const written = quoteWord(word, quote, single && !only!.isFolder) + (single && !only!.isFolder ? ' ' : '');
      // The home sign only means something without an escape.
      const rest = editor.text.slice(end);
      editor.replace(editor.text.slice(0, start) + written + rest.replace(/^ /, written.endsWith(' ') ? '' : ' '), start + written.length);
      return this.#line.update();
    }
    const { text, cursor } = editor;
    editor.cursor = text.length;
    this.#line.finish();
    const names = candidates.map(({ name, isFolder }) => ({ text: isFolder ? `${name}/` : name, ...(isFolder && { shown: bold(blue(`${name}/`)) }) }));
    this.#screen.write(inColumns(names, this.#screen.columns));
    editor.cursor = cursor;
    this.#line.show(this.#prompt());
  }

  /* -------------------------------------------------------- Running ------ */

  async #submit(): Promise<number> {
    const { editor } = this.#line;
    const source = editor.text;
    this.#line.finish();
    editor.reset();
    if (source.trim() === '') {
      this.#line.show(this.#prompt());
      return this.#exitCode;
    }
    this.history.add(source);
    this.#busy = true;
    this.#printed = 0;
    this.#abort = new AbortController();
    this.#setBusy(true);
    // From here until the prompt is back, everything typed has to wait.
    const run = this.#runScript(source);
    this.#idle = run.then(
      () => this.#showPrompt(),
      () => this.#showPrompt(),
    );
    this.#exitCode = await run;
    await this.#idle;
    this.#setBusy(false);
    return this.#exitCode;
  }

  async #runScript(source: string): Promise<number> {
    let pipelines;
    try {
      pipelines = parse(source);
    } catch (error) {
      this.#sayError(null, error instanceof ShellSyntaxError ? error.message : String(error));
      return 2;
    }
    let exitCode = this.#exitCode;
    for (const { when, commands } of pipelines) {
      if ((when === 'success' && exitCode !== 0) || (when === 'failure' && exitCode === 0)) continue;
      let input: FileContent | null = null;
      for (const [index, command] of commands.entries()) {
        const next = index < commands.length - 1 ? new Collector() : null;
        exitCode = await this.#runCommand(command, input, next);
        if (this.#abort.signal.aborted) return INTERRUPTED;
        input = next?.content ?? null;
      }
      this.#exitCode = exitCode;
    }
    return exitCode;
  }

  /** Runs one command. Never throws: whatever goes wrong becomes a line of text. */
  async #runCommand(command: SimpleCommand, input: FileContent | null, next: Collector | null): Promise<number> {
    let out: Sink = next;
    let err: Sink = null;
    let name: string | null = null;
    const files: (() => void)[] = [];
    try {
      const { words, isLiteral } = this.#expand(command);
      for (const redirect of command.redirects) {
        if (redirect.from === 'input') {
          input = this.fs.read(this.#target(redirect));
          continue;
        }
        const sink: Sink = redirect.to === 'output' ? out : redirect.to === 'errors' ? err : this.#openFile(redirect, files);
        if (redirect.from !== 'errors') out = sink;
        if (redirect.from !== 'output') err = sink;
      }
      name = words[0] ?? null;
      const io: CommandIo = {
        input,
        out: (content) => (out ? out.add(content) : this.#print(content)),
        err: (text) => (err ? err.add(text) : this.#print(red(this.#filter.push(text)))),
        onScreen: out === null,
        errorsOnScreen: err === null,
        columns: this.#screen.columns,
        signal: this.#abort.signal,
        source: command.source,
      };
      const exitCode = name === null ? 0 : await this.#dispatch(name, words.slice(1), isLiteral, io);
      for (const write of files) write();
      return exitCode;
    } catch (error) {
      if (this.#abort.signal.aborted) return INTERRUPTED;
      const text = error instanceof Error ? error.message : String(error);
      const known = error instanceof CommandError || error instanceof FsError || error instanceof ShellSyntaxError;
      if (err) (err as Collector).add(`${name ? `${name}: ` : ''}${text}\n`);
      else this.#sayError(name, known ? text : `Something went wrong: ${text}`);
      for (const write of files) write();
      return error instanceof CommandError ? error.exitCode : 1;
    }
  }

  #expand({ words }: SimpleCommand): { words: string[]; isLiteral: boolean } {
    const surroundings = { fs: this.fs, cwd: this.cwd, variable: (name: string) => this.#variable(name), patterns: true };
    const [first, ...others] = words;
    if (!first) return { words: [], isLiteral: false };
    const [part] = first.parts;
    if (part?.kind === 'text' && !part.quoted && /^[A-Za-z_]\w*=/.test(part.text)) {
      throw new CommandError('This shell has no variables. Give a program its settings as arguments or in a file.');
    }
    const [name, ...rest] = expandWord(first, surroundings);
    const isLiteral = this.commands().find((command) => command.name === (ALIASES[name ?? ''] ?? name))?.literal ?? false;
    const args = others.flatMap((word) => expandWord(word, { ...surroundings, patterns: !isLiteral }));
    return { words: [...(name === undefined ? [] : [name]), ...rest, ...args], isLiteral };
  }

  #variable(name: string): string {
    switch (name) {
      case '?':
        return String(this.#exitCode);
      case 'PWD':
        return this.cwd;
      case 'OLDPWD':
        return this.previousDirectory();
      case 'HOME':
        return '/';
      default:
        return '';
    }
  }

  #target({ to }: Redirect): string {
    if (typeof to === 'string') throw new ShellSyntaxError('Input can only come from a file.');
    const names = expandWord(to, { fs: this.fs, cwd: this.cwd, variable: (name) => this.#variable(name), patterns: true });
    if (names.length !== 1) throw new ShellSyntaxError('A redirect needs exactly one file.');
    return resolvePath(names[0]!, this.cwd);
  }

  /** The file is written at the end, so a command can read and replace the same one. */
  #openFile(redirect: Redirect, files: (() => void)[]): Collector {
    const path = this.#target(redirect);
    const collector = new Collector();
    if (path === '/dev/null') return collector;
    const stat = this.fs.stat(path);
    if (stat?.kind === 'dir') throw new FsError('EISDIR', path, `${path} is a folder.`);
    if (this.fs.stat(dirname(path))?.kind !== 'dir') throw new FsError('ENOENT', path, `${dirname(path)} doesn’t exist.`);
    files.push(() => {
      const all = new Collector();
      if (redirect.append && this.fs.exists(path)) all.add(this.fs.read(path));
      all.add(collector.content);
      this.fs.writeFile(path, all.content, { origin: 'terminal', createParents: false });
    });
    return collector;
  }

  async #dispatch(typed: string, args: string[], _: boolean, io: CommandIo): Promise<number> {
    const name = ALIASES[typed] ?? typed;
    const commands = this.commands();
    const command = commands.find((candidate) => candidate.name === name);
    if (command) return command.run(args, io, this);

    const advice = adviceFor(typed, this.host.runtimes.descriptors());
    if (advice) throw new CommandError(advice, NOT_FOUND);
    const path = this.#fileCalled(typed);
    if (path) {
      const shown = typed.replace(/^\.\//, '');
      throw new CommandError(`This is a file. Type ${commandForFile(path, this)} ${shown}`, 126);
    }
    const similar = closest(typed, commands.map((candidate) => candidate.name));
    throw new CommandError(`There is no such command here. ${similar ? `Did you mean ${similar}?` : 'Type help to see what there is.'}`, NOT_FOUND);
  }

  #fileCalled(name: string): string | null {
    try {
      const path = resolvePath(name, this.cwd);
      return this.fs.stat(path)?.kind === 'file' ? path : null;
    } catch {
      return null;
    }
  }

  async run(call: ProgramCall, io: CommandIo): Promise<number> {
    await this.host.saveAll();
    if (io.signal.aborted) return INTERRUPTED;
    const scripts = call.runtime.id === 'typescript' && call.entry ? scriptsOf(this.fs, call.entry) : [];
    const job = new ProgramJob(this.host, this.#screen, this.cwd, call, io);
    this.#job = job;
    const checking = scripts.length > 0 ? this.host.typeCheck(scripts) : null;
    try {
      return await job.done;
    } finally {
      this.#job = null;
      // Running doesn't wait for this, and doesn't fail because of it.
      checking?.then((found) => {
        const errors = found.filter(({ severity }) => severity === 'error');
        if (errors.length === 0) return;
        const note = `${plural(errors.length, 'type error')}. ${errors.length === 1 ? 'It doesn’t' : 'They don’t'} keep the program from running.`;
        this.#notify(`${this.#filter.push(formatDiagnostics(errors, this.cwd))}${quiet(note)}\n`);
      }).catch(() => undefined);
    }
  }

  /* --------------------------------------------------------- Output ------ */

  #print(content: FileContent): void {
    const text = this.#filter.push(typeof content === 'string' ? content : new TextDecoder().decode(content));
    if (this.#printed >= MAX_PRINTED) return;
    const room = MAX_PRINTED - this.#printed;
    this.#printed += text.length;
    this.#screen.write(text.length <= room ? text : `${text.slice(0, room)}\u001b[0m\n${quiet('The rest is not shown. head and tail print a part of a file.')}\n`);
  }

  #sayError(name: string | null, message: string): void {
    this.#print(`${red(this.#filter.push(name ? `${name}: ${message}` : message))}\n`);
  }
}
