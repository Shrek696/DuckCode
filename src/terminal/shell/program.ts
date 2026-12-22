import type { ConsoleLevel, RunEvent, RunHandle, RunPhase, RunResult, RuntimeDescriptor } from '../../runtime/types';
import { SequenceFilter } from '../filter';
import type { TerminalHost } from '../types';
import type { CommandIo, ProgramCall } from './commands/types';
import { toText } from './commands/types';
import { LineEditor } from './editor';
import { formatDuration, formatSize, formatTable, plural, relativePath } from './format';
import { History } from './history';
import { InputLine } from './input-line';
import type { Input } from './keys';
import { quiet, red, yellow } from './paint';
import { settledColumn, type Screen } from './screen';
import { StatusLine } from './status-line';

/** One running program: shows what it prints and gives it what is typed. */
export class ProgramJob {
  readonly done: Promise<number>;

  readonly #host: TerminalHost;
  readonly #screen: Screen;
  readonly #io: CommandIo;
  readonly #runtime: RuntimeDescriptor;
  readonly #cwd: string;
  readonly #handle: RunHandle;
  readonly #status: StatusLine;
  readonly #output = new SequenceFilter();
  readonly #errors = new SequenceFilter();
  /** Null when nobody can type: input comes from a file, or the language can't wait for it. */
  readonly #line: InputLine | null;
  readonly #typed = new History('', null);
  readonly #interactive: boolean;
  #keys: Promise<void> = Promise.resolve();
  #phase: RunPhase = 'starting';
  #detail = '';
  /** The last thing on the screen didn't end its line. */
  #midLine = false;
  #saidErrors = '';
  #ended = false;

  constructor(host: TerminalHost, screen: Screen, cwd: string, call: ProgramCall, io: CommandIo) {
    const { runtime, entry, code, args } = call;
    this.#host = host;
    this.#screen = screen;
    this.#io = io;
    this.#runtime = runtime;
    this.#cwd = cwd;
    this.#status = new StatusLine(screen);
    this.#interactive = entry === '' && code === undefined;
    const live = runtime.stdin === 'live' && io.input === null;
    this.#line = live ? new InputLine(screen, new LineEditor(this.#typed)) : null;
    const breakpoints = runtime.debugger ? host.breakpoints() : [];
    this.#handle = host.runtimes.run({
      runtime: runtime.id,
      entry,
      files: host.fs.snapshot(),
      cwd,
      network: host.networkAllowed(),
      limits: host.limits(),
      interactive: live,
      ...(code !== undefined && { code }),
      ...(args && args.length > 0 && { args }),
      ...(io.input !== null && { stdin: toText(io.input) }),
      ...(runtime.id === 'sql' && { database: host.sqlDatabase() }),
      ...(breakpoints.length > 0 && { debug: { breakpoints } }),
    });
    host.onRun(this.#handle, io.source);
    this.#handle.on((event) => this.#receive(event));
    this.done = this.#handle.done.then((result) => this.#finish(result));
  }

  stop(): void {
    this.#handle.stop();
  }

  /** Ctrl+C on the keyboard. At a prompt with something on it, only that goes away. */
  interrupt(): void {
    const line = this.#line;
    if (this.#interactive && line?.visible && line.editor.text !== '') {
      line.hide();
      line.editor.reset();
      return;
    }
    line?.hide();
    this.#print(quiet('^C'));
    this.stop();
  }

  key(input: Input): void {
    if (this.#line) this.#keys = this.#keys.then(() => this.#handleKey(this.#line!, input));
  }

  /** Puts everything back that was hidden while the screen changed its size. */
  resize(apply: () => void): void {
    this.#line?.hide();
    apply();
    void this.#reveal();
  }

  /* ---------------------------------------------------------- Input ------ */

  async #handleKey(line: InputLine, input: Input): Promise<void> {
    if (this.#ended) return;
    if (input.type === 'paste' && input.text.includes('\n')) {
      // Each line goes to the program as if it had been typed.
      const lines = input.text.split('\n');
      for (const [index, text] of lines.entries()) {
        if (text) line.editor.insert(text);
        if (index < lines.length - 1) await this.#submit(line);
      }
      return this.#reveal(true);
    }
    switch (line.editor.handle(input)) {
      case 'submit':
        return this.#submit(line);
      case 'end':
        return this.#handle.closeStdin();
      case 'complete':
        line.editor.insert(this.#interactive ? '    ' : '\t');
        return this.#reveal(true);
      case 'changed':
        return this.#reveal(true);
    }
  }

  async #submit(line: InputLine): Promise<void> {
    const { text } = line.editor;
    await this.#reveal(true);
    if (line.visible) line.finish();
    else this.#screen.write('\r\n');
    this.#midLine = false;
    this.#typed.add(text);
    line.editor.reset();
    this.#handle.write(`${text}\n`);
  }

  /** Shows what was typed, right behind what the program has printed. */
  async #reveal(always = false): Promise<void> {
    const line = this.#line;
    if (!line || this.#status.visible || this.#ended || (line.editor.text === '' && !line.editor.search && !always)) return;
    if (line.visible) return line.update();
    let column = await settledColumn(this.#screen);
    if (this.#ended || line.visible || this.#status.visible) return;
    if (column >= this.#screen.columns) {
      this.#screen.write('\r\n');
      column = 0;
    }
    line.show('', column);
  }

  /* --------------------------------------------------------- Output ------ */

  #receive(event: RunEvent): void {
    const { onScreen, errorsOnScreen } = this.#io;
    switch (event.type) {
      case 'phase':
        this.#phase = event.phase;
        this.#detail = event.detail ?? '';
        if (event.phase === 'running' || event.phase === 'paused') {
          this.#status.clear();
          void this.#reveal();
        } else {
          this.#say(this.#describePhase());
        }
        return;
      case 'progress': {
        const amount = event.total ? `${formatSize(event.loaded)} of ${formatSize(event.total)}, ${Math.floor((event.loaded / event.total) * 100)} %` : formatSize(event.loaded);
        return this.#say(`${this.#describePhase()}  ${amount}`);
      }
      case 'stdout':
        return onScreen ? this.#print(this.#output.push(event.text)) : this.#io.out(event.text);
      case 'stderr':
        this.#saidErrors = (this.#saidErrors + event.text).slice(-2000);
        return errorsOnScreen ? this.#print(red(this.#errors.push(event.text))) : this.#io.err(event.text);
      case 'console': {
        const isError = event.level === 'error' || event.level === 'warn';
        if (isError ? errorsOnScreen : onScreen) return this.#print(`${this.#output.push(tint(event.level, event.ansi))}\n`);
        return isError ? this.#io.err(`${event.text}\n`) : this.#io.out(`${event.text}\n`);
      }
      case 'table': {
        const text = formatTable(event.table, this.#screen.columns, onScreen);
        return onScreen ? this.#print(text) : this.#io.out(text);
      }
      case 'image':
        return this.#print(`${this.#freshLine()}${quiet(`[${this.#errors.push(event.title ?? 'Image')}: the Output panel shows it]`)}\n`);
      case 'files':
        return this.#save(event.changes);
      case 'paused': {
        const [frame] = event.pause.frames;
        const place = frame ? ` at ${relativePath(frame.path, this.#cwd)}:${frame.line}` : '';
        return this.#print(`${this.#freshLine()}${yellow(`Paused${place}`)}${quiet('. The Debugger panel goes on from here.')}\n`);
      }
    }
  }

  /** Writes what the program prints, underneath what is being typed. */
  #print(text: string): void {
    if (text === '' || text === red('')) return;
    this.#status.clear();
    const typing = this.#line?.visible ?? false;
    this.#line?.hide();
    this.#screen.write(text);
    this.#midLine = !/\n(?:\u001b\[[\d;]*m)*$/.test(text);
    if (typing) void this.#reveal();
  }

  #freshLine(): string {
    return this.#midLine ? '\r\n' : '';
  }

  #say(text: string): void {
    this.#status.set(text, () => {
      this.#line?.hide();
      if (this.#midLine) this.#screen.write('\r\n');
      this.#midLine = false;
    });
  }

  #describePhase(): string {
    const { name } = this.#runtime;
    switch (this.#phase) {
      case 'authorizing':
        return 'Waiting for your permission';
      case 'downloading':
        return `Downloading ${this.#detail || name}`;
      case 'installing':
        return `Installing ${this.#detail}`;
      case 'compiling':
        return 'Compiling';
      default:
        return `Starting ${name}`;
    }
  }

  #save(changes: Extract<RunEvent, { type: 'files' }>['changes']): void {
    const { rejected } = this.#host.fs.applyChanges(changes, 'runtime');
    const [first] = rejected;
    if (!first) return;
    const more = rejected.length > 1 ? ` The same goes for ${plural(rejected.length - 1, 'more file')}.` : '';
    this.#print(`${this.#freshLine()}${red(this.#errors.push(`${first.path.slice(0, 200)} was not saved: ${first.reason}${more}`))}\n`);
  }

  /* ------------------------------------------------------------ End ------ */

  async #finish(result: RunResult): Promise<number> {
    this.#ended = true;
    this.#status.clear();
    // What was typed too late is of no use to the next command either.
    this.#line?.hide();
    this.#output.reset();
    this.#errors.reset();
    this.#screen.write('\u001b[0m\u001b[?25h');
    if ((await settledColumn(this.#screen)) > 0) this.#screen.write('\r\n');
    const summary = this.#summarize(result);
    if (summary) this.#screen.write(`${summary}\n`);
    return result.exitCode;
  }

  /** Only what isn't obvious from what the program printed. */
  #summarize({ reason, exitCode, durationMs, message }: RunResult): string {
    const time = durationMs >= 1000 ? ` after ${formatDuration(durationMs)}` : '';
    switch (reason) {
      case 'completed':
        return time ? quiet(`Finished${time}`) : '';
      case 'stopped':
        return time ? quiet(`Stopped${time}`) : '';
      case 'error': {
        // The usual message only repeats the exit code. Others explain something.
        const explains = message && !/exit code/.test(message) && this.#saidErrors.trim() === '';
        return explains ? red(message) : quiet(`Exit code ${exitCode}${time}`);
      }
      default:
        return message && !this.#saidErrors.includes(message) ? yellow(message) : '';
    }
  }
}

/** Warnings and errors stand out, unless they bring colours of their own. */
function tint(level: ConsoleLevel, ansi: string): string {
  if (ansi.includes('\u001b')) return ansi;
  if (level === 'error') return red(ansi);
  return level === 'warn' ? yellow(ansi) : ansi;
}
