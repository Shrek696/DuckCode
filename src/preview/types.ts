import type { FileSnapshot, SourceLocation, Unsubscribe } from '../shared/types';
import type { ConsoleLevel } from '../runtime/types';

export interface PreviewOptions {
  /** Off by default. When off, the page cannot reach any server. */
  network: boolean;
  /** Interrupts loops that block the page for several seconds. */
  loopGuard: boolean;
}

export type PreviewState = 'idle' | 'loading' | 'ready' | 'unresponsive' | 'stopped';

export type PreviewEvent =
  | { type: 'state'; state: PreviewState }
  | { type: 'console'; level: ConsoleLevel; text: string; location?: SourceLocation }
  /** Uncaught errors, unhandled rejections and build errors. */
  | { type: 'error'; message: string; stack?: string; location?: SourceLocation }
  /** The page asked for a project file that does not exist. */
  | { type: 'missing'; url: string; from?: string }
  /** The browser refused a request because of the sandbox policy. */
  | { type: 'blocked'; url: string; directive: string }
  /** The page asked for `console.clear()`. */
  | { type: 'clear' }
  | { type: 'navigated'; path: string };

export interface PreviewSession {
  readonly state: PreviewState;
  /** Puts the sandboxed frame in the page. It fills `container`. */
  mount(container: HTMLElement): void;
  /** Builds the page from the snapshot and shows it. Newer calls win. */
  load(snapshot: FileSnapshot, entry: string, options: PreviewOptions): Promise<void>;
  /** Removes the frame, which ends every script in it. */
  stop(): void;
  on(listener: (event: PreviewEvent) => void): Unsubscribe;
  dispose(): void;
}
