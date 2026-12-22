import type {
  Diagnostic,
  FileChange,
  FileSnapshot,
  SourceLocation,
  Unsubscribe,
} from '../shared/types';

/**
 * The runtime contract.
 *
 * The UI and the terminal only ever talk to a `RuntimeManager`. They never know
 * whether a language runs in a worker, through WASI or anywhere else, which is
 * what keeps adding a language a local change (see docs/RUNTIMES.md).
 */

export type RuntimeId =
  | 'javascript'
  | 'typescript'
  | 'python'
  | 'sql'
  | 'php'
  | 'c'
  | 'cpp'
  | 'go'
  | 'java';

export type Availability = { ok: true } | { ok: false; reason: string };

export interface RuntimeDescriptor {
  id: RuntimeId;
  /** "Python" */
  name: string;
  /** "CPython 3.14 on WebAssembly (Pyodide)" */
  engine: string;
  /** With the dot: ".py" */
  extensions: string[];
  /** Monaco language ids this runtime can execute. */
  languageIds: string[];
  /** The command that runs a file in the terminal: "python". */
  command: string;
  /** Uncompressed bytes fetched the first time the runtime is used. */
  downloadBytes: number;
  /** "live" can be typed while the program runs, "upfront" must be given before. */
  stdin: 'live' | 'upfront' | 'none';
  repl: boolean;
  packages: boolean;
  /** True only when breakpoints, stepping and variables work in this browser. */
  debugger: boolean;
  /** Honest limitations, shown to the user word for word. */
  limitations: string[];
  availability: Availability;
}

export type RuntimeState = 'not-loaded' | 'downloading' | 'starting' | 'ready' | 'failed';

export interface RuntimeStatus {
  id: RuntimeId;
  state: RuntimeState;
  /** The runtime's files are in the local cache, so no download is needed. */
  cached: boolean;
  progress?: { loaded: number; total: number | null };
  error?: string;
}

export interface RunLimits {
  /** Wall-clock limit in ms once the program starts. 0 disables it. */
  timeMs: number;
  /** Total characters of output before the run is stopped. */
  outputChars: number;
}

export const DEFAULT_LIMITS: RunLimits = {
  timeMs: 5 * 60_000,
  outputChars: 2_000_000,
};

export interface RunRequest {
  runtime: RuntimeId;
  /** Project path of the file to run. Ignored when `code` is given. */
  entry: string;
  /** Inline source, for `python -c` and for running a selection. */
  code?: string;
  args?: string[];
  files: FileSnapshot;
  /** Working directory. Defaults to "/". */
  cwd?: string;
  /** Input available before the program starts. */
  stdin?: string;
  /** Someone is there to answer stdin requests through `RunHandle.write`. */
  interactive?: boolean;
  /** Off unless the user turned network access on for this project. */
  network?: boolean;
  limits?: Partial<RunLimits>;
  debug?: { breakpoints: Breakpoint[]; stopOnEntry?: boolean };
  /** SQL only: the project file the session database is loaded from and saved to. */
  database?: string | null;
}

export type RunPhase =
  | 'authorizing'
  | 'downloading'
  | 'starting'
  | 'installing'
  | 'compiling'
  | 'running'
  | 'paused';

export type ConsoleLevel = 'log' | 'info' | 'warn' | 'error' | 'debug';

export type RunEvent =
  | { type: 'phase'; phase: RunPhase; detail?: string }
  | { type: 'progress'; label: string; loaded: number; total: number | null }
  | { type: 'stdout'; text: string }
  | { type: 'stderr'; text: string }
  /** `text` is plain. `ansi` is the same message coloured for a terminal. */
  | { type: 'console'; level: ConsoleLevel; text: string; ansi: string; location?: SourceLocation }
  | { type: 'diagnostic'; diagnostic: Diagnostic }
  | { type: 'table'; table: ResultTable }
  | { type: 'image'; mime: 'image/png'; bytes: Uint8Array; title?: string }
  | { type: 'files'; changes: FileChange[] }
  /** The program is blocked reading stdin. Answer with `write`. */
  | { type: 'stdin-request' }
  | { type: 'paused'; pause: DebugPause }
  | { type: 'resumed' };

export type RunEndReason =
  | 'completed'
  | 'error'
  | 'stopped'
  | 'timeout'
  | 'output-limit'
  | 'crashed'
  | 'unavailable'
  | 'denied';

export interface RunResult {
  exitCode: number;
  reason: RunEndReason;
  /** Time the program itself ran, without downloads or runtime start-up. */
  durationMs: number;
  /** Downloads plus runtime start-up. */
  startupMs: number;
  /** One sentence for the user when `reason` is not "completed". */
  message?: string;
}

export interface RunHandle {
  readonly id: string;
  readonly request: RunRequest;
  /** Resolves exactly once and never rejects. */
  readonly done: Promise<RunResult>;
  /** Events that arrived before the first listener are replayed to it. */
  on(listener: (event: RunEvent) => void): Unsubscribe;
  write(text: string): void;
  closeStdin(): void;
  /** Always works, also against `while (true) {}`. */
  stop(): void;
  readonly debug: DebugController | null;
}

export interface RuntimeManager {
  descriptors(): RuntimeDescriptor[];
  descriptor(id: RuntimeId): RuntimeDescriptor;
  /** The runtime that executes this file, or null when it is editor-only. */
  forPath(path: string): RuntimeDescriptor | null;

  run(request: RunRequest): RunHandle;
  active(): RunHandle[];
  stopAll(): void;

  status(id: RuntimeId): RuntimeStatus;
  onStatus(listener: (status: RuntimeStatus) => void): Unsubscribe;
  /** Downloads a runtime into the local cache without starting it. */
  download(id: RuntimeId, signal?: AbortSignal): Promise<void>;
  /** Removes a runtime from the local cache. */
  evict(id: RuntimeId): Promise<void>;

  /** Every run passes through here first: imported projects need consent. */
  setAuthorizer(authorize: (request: RunRequest) => Promise<boolean>): void;

  readonly sql: SqlSession;
  /** Destroys the sandbox, so nothing survives a project switch. */
  reset(): void;
}

/* ------------------------------------------------------------------ SQL --- */

export type SqlValue = string | number | null | { blobBytes: number; hex: string };

export interface ResultTable {
  /** The statement that produced it, trimmed. */
  statement: string;
  columns: string[];
  rows: SqlValue[][];
  /** Rows the statement produced; `rows` may hold fewer. */
  rowCount: number;
  truncated: boolean;
  /** For INSERT, UPDATE and DELETE. */
  rowsAffected?: number;
  durationMs: number;
}

export interface SqlObject {
  type: 'table' | 'view' | 'index' | 'trigger';
  name: string;
  columns: { name: string; type: string; primaryKey: boolean; notNull: boolean }[];
  rowCount: number | null;
}

/** A project file that holds the database. */
export interface DatabaseFile {
  /** Null while the file doesn't exist yet. */
  read(): Uint8Array | null;
  write(bytes: Uint8Array): void;
}

export interface SqlSession {
  /** Chooses the database: a file of the project, or null for a temporary one. */
  open(file: DatabaseFile | null): void;
  /** Tables, views, indexes and triggers of the session database. */
  schema(): Promise<SqlObject[]>;
  exportDatabase(): Promise<Uint8Array>;
  /** Replaces the session database. Rejects when the bytes are not SQLite. */
  importDatabase(bytes: Uint8Array): Promise<void>;
  resetDatabase(): Promise<void>;
  onChange(listener: () => void): Unsubscribe;
}

/* ---------------------------------------------------------------- Debug --- */

export interface Breakpoint {
  path: string;
  line: number;
  condition?: string;
}

export interface DebugFrame {
  id: number;
  name: string;
  path: string;
  line: number;
}

export interface DebugVariable {
  name: string;
  type: string;
  value: string;
  /** Set when the value can be expanded with `DebugController.children`. */
  ref?: number;
}

export interface DebugPause {
  reason: 'breakpoint' | 'step' | 'pause' | 'exception' | 'entry';
  message?: string;
  /** Innermost frame first. */
  frames: DebugFrame[];
}

export interface DebugController {
  resume(): void;
  stepOver(): void;
  stepInto(): void;
  stepOut(): void;
  setBreakpoints(breakpoints: Breakpoint[]): void;
  scopes(frameId: number): Promise<{ name: string; variables: DebugVariable[] }[]>;
  children(ref: number): Promise<DebugVariable[]>;
  evaluate(expression: string, frameId: number): Promise<DebugVariable>;
}
