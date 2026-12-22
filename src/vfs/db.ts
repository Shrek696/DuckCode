import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { FileContent, FileSnapshot } from '../shared/types';
import type { FileKind } from './types';

export type ProjectOrigin =
  | { type: 'template'; template: string }
  | { type: 'zip'; file: string }
  | { type: 'folder'; folder: string }
  | { type: 'github'; repo: string; ref: string; commit: string }
  | { type: 'copy'; of: string };

export type RunTarget =
  | { type: 'auto' }
  | { type: 'file'; path: string }
  | { type: 'preview'; path: string };

export interface ProjectSettings {
  /** Lets this project's code reach the internet. Off by default. */
  network: boolean;
  runTarget: RunTarget;
  /** The SQLite file SQL scripts work on. Null means a temporary database. */
  database: string | null;
}

export interface ProjectMeta {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  openedAt: number;
  origin: ProjectOrigin;
  /** Imported code only runs after the user agreed to it. */
  trusted: boolean;
  /** Extension of the most common code file, for the project's badge. */
  mainType: string | null;
  fileCount: number;
  bytes: number;
  settings: ProjectSettings;
  /** Set while the project waits in the recovery bin. */
  deletedAt?: number;
}

export interface FileRow {
  projectId: string;
  path: string;
  kind: FileKind;
  content: FileContent;
  mtime: number;
}

/** Files that were deleted, kept so they can come back. */
export interface BinEntry {
  id: string;
  projectId: string;
  path: string;
  kind: FileKind;
  deletedAt: number;
  bytes: number;
  snapshot: FileSnapshot;
}

/** A copy of a whole project at one moment. */
export interface Backup {
  id: string;
  projectId: string;
  createdAt: number;
  label: string;
  automatic: boolean;
  fileCount: number;
  bytes: number;
  snapshot: FileSnapshot;
}

export interface WorkspaceRow {
  projectId: string;
  state: unknown;
}

interface DuckSchema extends DBSchema {
  projects: { key: string; value: ProjectMeta };
  files: { key: [string, string]; value: FileRow };
  bin: { key: string; value: BinEntry; indexes: { project: string } };
  backups: { key: string; value: Backup; indexes: { project: string } };
  workspaces: { key: string; value: WorkspaceRow };
}

export type DuckDb = IDBPDatabase<DuckSchema>;

const NAME = 'duckcode';
const VERSION = 1;

let connection: Promise<DuckDb> | null = null;

export function database(): Promise<DuckDb> {
  connection ??= openDB<DuckSchema>(NAME, VERSION, {
    upgrade(db) {
      db.createObjectStore('projects', { keyPath: 'id' });
      db.createObjectStore('files', { keyPath: ['projectId', 'path'] });
      db.createObjectStore('bin', { keyPath: 'id' }).createIndex('project', 'projectId');
      db.createObjectStore('backups', { keyPath: 'id' }).createIndex('project', 'projectId');
      db.createObjectStore('workspaces', { keyPath: 'projectId' });
    },
    blocking() {
      // A newer version of DuckCode in another tab wants to upgrade.
      void connection?.then((db) => db.close());
      connection = null;
    },
    terminated() {
      connection = null;
    },
  }).catch((error: unknown) => {
    connection = null;
    throw error;
  });
  return connection;
}

/** Every row of one project. Compound keys sort by project first. */
export function projectRange(projectId: string): IDBKeyRange {
  return IDBKeyRange.bound([projectId], [projectId, []]);
}

/** Everything below a folder: "/" sorts right before "0". */
export function treeRange(projectId: string, path: string): IDBKeyRange {
  return IDBKeyRange.bound([projectId, `${path}/`], [projectId, `${path}0`], false, true);
}

export function newId(): string {
  return crypto.randomUUID();
}

export function isQuotaError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'QuotaExceededError';
}
