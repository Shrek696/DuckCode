import type { Breakpoint, DebugFrame, DebugPause } from '../../../runtime/types';
import type { FileSnapshot } from '../../../shared/types';
import { ProjectFiles, ROOT, type EmscriptenFs } from '../emscripten-files';
import { describe, serveEngine, type BaseConfig, type Program } from '../kernel';
import { installPackages, makeSnapshot, startPython, type Packages, type PyodideAPI } from './pyodide';

/** Runs Python programs. Every run gets its own, fresh interpreter. */
export interface PythonConfig extends BaseConfig {
  /** Project path of the program, or null for `code` or the interactive mode. */
  entry: string | null;
  /** `python -c`. */
  code: string | null;
  args: string[];
  cwd: string;
  files: FileSnapshot;
  network: boolean;
  debug: DebugOptions | null;
}

export interface DebugOptions {
  breakpoints: Breakpoint[];
  stopOnEntry: boolean;
}

/** What the debugger is asked to do. Those without an id expect no answer. */
interface DebugCommand {
  id?: number;
  name: string;
  params?: unknown;
}

/** The Python side, duckcode.py. */
interface Harness {
  prepare(host: object, argv: string[], folder: string): void;
  find_packages(source: string | Uint8Array, filename: string, folder: string): string[];
  run: PromisingFunction<[source: string, filename: string, isFile: boolean, debug?: DebugOptions]>;
  interact: PromisingFunction<[]>;
  finish_tasks(): Promise<void>;
}

/** A Python function. `callPromising` lets it wait for JavaScript promises. */
interface PromisingFunction<Args extends unknown[]> {
  (...args: Args): number;
  callPromising(...args: Args): Promise<number>;
}

const canPause = 'Suspending' in WebAssembly;
const INLINE = '<string>';

let python: PyodideAPI;
let harness: Harness;

serveEngine<PythonConfig>({
  build: makeSnapshot,

  async boot(assets) {
    python = await startPython(assets);
    harness = python.pyimport('_duckcode') as Harness;
  },

  async run(program, config) {
    const { entry, code, cwd, files, args, debug } = config;
    connectStreams(program);
    const project = new ProjectFiles(
      python.FS as unknown as EmscriptenFs,
      (changes) => program.emit({ type: 'files', changes }),
      program.stderr,
    );
    const install = async (names: string[]): Promise<void> => {
      const packages = await program.request<Packages>('packages', names);
      await installPackages(python, names, packages);
    };
    project.mount(files, cwd);

    const filename = entry === null ? INLINE : ROOT + entry;
    const folder = entry === null ? '' : filename.slice(0, filename.lastIndexOf('/'));
    const argv = [entry === null ? '-c' : relativeTo(cwd, entry), ...args];
    harness.prepare(hostFunctions(program, config, project, install), argv, folder);

    let run: () => Promise<number>;
    if (entry === null && code === null) {
      run = () => harness.interact.callPromising();
    } else {
      const source = code ?? python.FS.readFile(filename, { encoding: 'utf8' });
      const packages = harness.find_packages(source, filename, folder || ROOT + cwd);
      if (packages.length > 0) await install(packages);
      run = async () => {
        if (canPause) return harness.run.callPromising(source, filename, entry !== null, ...(debug ? [debug] : []));
        const exitCode = harness.run(source, filename, entry !== null);
        await harness.finish_tasks();
        return exitCode;
      };
    }
    program.started();
    const exitCode = await run().catch((error: unknown) => explainCrash(program, error));
    project.sync();
    return exitCode;
  },
});

/** Not an exception in the program: the interpreter itself is gone. */
function explainCrash(program: Program, error: unknown): number {
  const { name, status } = error as { name?: string; status?: number };
  if (name === 'Exit' && status !== undefined) return status; // os._exit()
  const message = describe(error);
  program.stderr(
    /call stack|recursion/i.test(message)
      ? 'Python ran out of stack space. The program calls functions too deeply, or its data is nested too deeply.\n'
      : `Python crashed and had to stop: ${message}\n`,
  );
  return 134;
}

/** What the Python side can call. */
function hostFunctions(
  program: Program,
  config: PythonConfig,
  project: ProjectFiles,
  install: (names: string[]) => Promise<void>,
): object {
  // Python sees undefined as None and null as something else entirely.
  const lineOrEnd = (line: string | null | undefined): string | undefined => (line === null ? '' : line);
  return {
    ...debugFunctions(program),
    network: config.network,
    interactive: () => config.interactive,
    takeLine: () => lineOrEnd(program.stdin.takeLine()),
    readLine: async () => lineOrEnd(await program.stdin.readLine()),
    explainInput: () =>
      program.stderr('This browser can’t pause Python to wait for input. Pass it in when you start the program: python main.py < input.txt\n'),
    sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
    install,
    sync: () => project.sync(),
    image: (bytes: Uint8Array, title: string) => program.emit({ type: 'image', mime: 'image/png', bytes, title }),
    diagnostic(path: string, line: number, column: number, endLine: number | undefined, endColumn: number | undefined, message: string) {
      program.emit({
        type: 'diagnostic',
        diagnostic: {
          path,
          line,
          column,
          ...(endLine !== undefined && endColumn !== undefined && { endLine, endColumn }),
          severity: 'error',
          message,
          source: 'Python',
        },
      });
    },
  };
}

/** The debugger waits here for commands while the program is paused. */
function debugFunctions(program: Program): object {
  const queue: DebugCommand[] = [];
  const answers = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  let isPaused = false;
  let changedBreakpoints: Breakpoint[] | undefined;
  const waitingTasks: (() => void)[] = [];
  let nextId = 1;
  let wake: ((command: DebugCommand) => void) | null = null;

  const send = (command: DebugCommand): void => {
    if (!isPaused) return;
    if (!wake) return void queue.push(command);
    wake(command);
    wake = null;
  };
  const ask = (name: string) => (params: unknown) =>
    new Promise((resolve, reject) => {
      if (!isPaused) return reject(new Error('The program is not paused.'));
      const id = nextId++;
      answers.set(id, { resolve, reject });
      send({ id, name, params });
    });

  for (const name of ['resume', 'stepOver', 'stepInto', 'stepOut']) program.answer(name, () => send({ name }));
  for (const name of ['scopes', 'children', 'evaluate']) program.answer(name, ask(name));
  program.answer('breakpoints', (breakpoints: Breakpoint[]) => {
    if (isPaused) send({ name: 'breakpoints', params: breakpoints });
    // Python picks them up itself, on the stack where the program is.
    else changedBreakpoints = breakpoints;
  });

  return {
    paused(reason: DebugPause['reason'], message: string | undefined, frames: DebugFrame[]) {
      isPaused = true;
      program.emit({ type: 'paused', pause: { reason, ...(message !== undefined && { message }), frames } });
    },
    resumed() {
      isPaused = false;
      queue.length = 0;
      for (const { reject } of answers.values()) reject(new Error('The program goes on.'));
      answers.clear();
      program.emit({ type: 'resumed' });
      for (const goOn of waitingTasks.splice(0)) goOn();
    },
    untilResumed: () => new Promise<void>((resolve) => waitingTasks.push(resolve)),
    takeBreakpoints() {
      const breakpoints = changedBreakpoints;
      changedBreakpoints = undefined;
      return breakpoints;
    },
    nextCommand: () =>
      new Promise<DebugCommand>((resolve) => {
        const next = queue.shift();
        if (next) resolve(next);
        else wake = resolve;
      }),
    answer(id: number, ok: boolean, value: unknown) {
      const waiter = answers.get(id);
      answers.delete(id);
      if (ok) waiter?.resolve(value);
      else waiter?.reject(new Error(String(value)));
    },
  };
}

/** Python writes bytes. Characters may be split between two writes. */
function connectStreams(program: Program): void {
  const stream = (send: (text: string) => void) => {
    const decoder = new TextDecoder();
    return {
      isatty: true,
      write(bytes: Uint8Array): number {
        send(decoder.decode(bytes, { stream: true }));
        return bytes.length;
      },
    };
  };
  python.setStdout(stream(program.stdout));
  python.setStderr(stream(program.stderr));
}

/** The name a program sees as sys.argv[0], as if it had been typed in `cwd`. */
function relativeTo(cwd: string, path: string): string {
  const prefix = cwd === '/' ? '/' : `${cwd}/`;
  return path.startsWith(prefix) ? path.slice(prefix.length) : ROOT + path;
}
