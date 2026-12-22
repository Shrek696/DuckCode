import type { ITheme } from '@xterm/xterm';
import type { Diagnostic, SourceLocation, Unsubscribe } from '../shared/types';
import type { Breakpoint, RunHandle, RunLimits, RuntimeManager } from '../runtime/types';
import type { ProjectFs } from '../vfs/types';

/** What the shell needs from the rest of the IDE. */
export interface TerminalHost {
  fs: ProjectFs;
  runtimes: RuntimeManager;
  projectName: string;
  /** Network permission of the current project. */
  networkAllowed(): boolean;
  /** Project file the SQL session is bound to, or null for a temporary database. */
  sqlDatabase(): string | null;
  /** The user's limits for running programs. */
  limits(): Partial<RunLimits>;
  /** Breakpoints of the project. Runs of languages with a debugger stop at them. */
  breakpoints(): Breakpoint[];
  /** Writes unsaved editor content to the file system. Called before every run. */
  saveAll(): Promise<void>;
  openFile(path: string, location?: SourceLocation): void;
  openPreview(entry?: string): void;
  /** Real TypeScript diagnostics from the language service. */
  typeCheck(paths: string[]): Promise<Diagnostic[]>;
  /** Lets the Output and Problems panels follow a run started here. */
  onRun(handle: RunHandle, commandLine: string): void;
}

export interface TerminalAppearance {
  theme: ITheme;
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  cursorBlink: boolean;
  /** Text is brightened or darkened until it reaches this contrast, such as 4.5. */
  minimumContrast: number;
}

export interface TerminalSession {
  readonly busy: boolean;
  /** The shell's working directory, "/" at the start. */
  readonly cwd: string;
  attach(element: HTMLElement): void;
  detach(): void;
  /** Types a command for the user and runs it. Resolves with the exit code. */
  execute(commandLine: string): Promise<number>;
  /** Same as Ctrl+C. */
  interrupt(): void;
  clear(): void;
  focus(): void;
  fit(): void;
  setAppearance(appearance: TerminalAppearance): void;
  onBusy(listener: (busy: boolean) => void): Unsubscribe;
  dispose(): void;
}
