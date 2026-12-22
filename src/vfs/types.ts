import type { FileChange, FileContent, FileSnapshot, Unsubscribe } from '../shared/types';

export type FileKind = 'file' | 'dir';

export interface FileStat {
  path: string;
  name: string;
  kind: FileKind;
  /** Bytes for files, 0 for directories. */
  size: number;
  mtime: number;
  /** True when the content is held as bytes rather than text. */
  binary: boolean;
}

/** Who caused a change. Editors use it to avoid reacting to their own writes. */
export type ChangeOrigin = 'user' | 'editor' | 'terminal' | 'runtime' | 'import' | 'restore';

export type FsEvent =
  | { type: 'create'; path: string; kind: FileKind; origin: ChangeOrigin }
  | { type: 'update'; path: string; kind: 'file'; origin: ChangeOrigin }
  | { type: 'delete'; path: string; kind: FileKind; origin: ChangeOrigin }
  | { type: 'move'; from: string; path: string; kind: FileKind; origin: ChangeOrigin };

export type FsErrorCode =
  | 'ENOENT'
  | 'EEXIST'
  | 'ENOTDIR'
  | 'EISDIR'
  | 'ENOTEMPTY'
  | 'EINVAL'
  | 'EFBIG'
  | 'ENOSPC';

export class FsError extends Error {
  readonly code: FsErrorCode;
  readonly path: string;

  constructor(code: FsErrorCode, path: string, message: string) {
    super(message);
    this.name = 'FsError';
    this.code = code;
    this.path = path;
  }
}

export interface MutateOptions {
  origin?: ChangeOrigin;
}

export interface WriteOptions extends MutateOptions {
  /** Create missing parent directories. Defaults to true. */
  createParents?: boolean;
}

export interface MoveOptions extends MutateOptions {
  /** Replace an existing file at the destination. Defaults to false. */
  overwrite?: boolean;
}

export interface ApplyReport {
  written: number;
  deleted: number;
  /** Changes that were refused, with the reason. */
  rejected: { path: string; reason: string }[];
}

/**
 * One project's files.
 *
 * Reads and writes are synchronous against an in-memory tree, so the terminal,
 * the explorer and the editor always agree. Persistence to IndexedDB happens
 * behind it; `flush()` resolves once everything has been committed.
 */
export interface ProjectFs {
  readonly projectId: string;
  /** Goes up by one on every mutation. */
  readonly version: number;

  exists(path: string): boolean;
  stat(path: string): FileStat | null;
  /** Direct children, directories first, natural sort order. */
  list(dir: string): FileStat[];
  /** Every descendant of `dir`, depth first, directories before their content. */
  walk(dir?: string): FileStat[];

  readText(path: string): string;
  readBytes(path: string): Uint8Array;
  /** The stored representation, whichever it is. */
  read(path: string): FileContent;

  writeFile(path: string, content: FileContent, options?: WriteOptions): void;
  mkdir(path: string, options?: MutateOptions & { recursive?: boolean }): void;
  move(from: string, to: string, options?: MoveOptions): void;
  /** Copies files or whole directories. */
  copy(from: string, to: string, options?: MoveOptions): void;
  /** Deletes. The project layer keeps deleted files in a recovery bin. */
  remove(path: string, options?: MutateOptions & { recursive?: boolean }): void;

  snapshot(): FileSnapshot;
  /** Applies what a program wrote. Every path is re-validated. */
  applyChanges(changes: FileChange[], origin?: ChangeOrigin): ApplyReport;

  subscribe(listener: (events: FsEvent[]) => void): Unsubscribe;
  flush(): Promise<void>;
}

/** Practical limits. They protect the tab, not the user's ambitions. */
export const FS_LIMITS = {
  maxFileBytes: 64 * 1024 * 1024,
  maxProjectBytes: 512 * 1024 * 1024,
  maxFiles: 20_000,
  maxPathLength: 512,
  maxNameLength: 200,
  maxDepth: 40,
} as const;
