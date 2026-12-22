/**
 * Types shared by every layer. Nothing in here may import from a feature module:
 * this file is the bottom of the dependency graph.
 *
 * Paths are always absolute, POSIX style and normalised ("/src/main.py").
 * The project root is "/". See `src/vfs/paths.ts` for the only functions that
 * are allowed to turn untrusted input into a path.
 */

export type Severity = 'error' | 'warning' | 'info' | 'hint';

/** A place in a project file. Lines and columns are 1-based. */
export interface SourceLocation {
  path: string;
  line: number;
  column?: number;
}

export interface Diagnostic {
  path: string;
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;
  severity: Severity;
  message: string;
  /** Who reported it: "TypeScript", "Ruff", "Python", "clang", "SQLite"... */
  source: string;
  code?: string;
}

export type FileContent = string | Uint8Array;

export interface FileEntry {
  path: string;
  content: FileContent;
}

/** A frozen copy of a project's files, safe to hand to a runtime. */
export interface FileSnapshot {
  files: FileEntry[];
  /** Every directory, including empty ones. Never contains "/". */
  dirs: string[];
}

/** A change a program made to its copy of the project. */
export type FileChange =
  | { type: 'write'; path: string; content: FileContent }
  | { type: 'mkdir'; path: string }
  | { type: 'delete'; path: string };

export type Unsubscribe = () => void;
