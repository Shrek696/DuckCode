import type { FileSnapshot } from '../shared/types';
import {
  database,
  newId,
  projectRange,
  type Backup,
  type BinEntry,
  type ProjectMeta,
  type ProjectOrigin,
  type ProjectSettings,
} from './db';
import { utf8Length } from './memory-fs';
import { extname, isWithin } from './paths';
import { PersistentFs, type RemovedTree } from './persistent-fs';

const DAY = 24 * 60 * 60 * 1000;
/** How long deleted things stay recoverable. */
export const BIN_DAYS = 30;
const MAX_BIN_ENTRY_BYTES = 64 * 1024 * 1024;
const MAX_AUTOMATIC_BACKUPS = 8;

/** Extensions that say what a project is about, most telling first. */
const TELLING_TYPES = [
  '.py', '.ts', '.tsx', '.sql', '.php', '.cpp', '.cc', '.c', '.rs', '.go', '.java', '.cs', '.kt',
  '.swift', '.rb', '.js', '.jsx', '.html', '.css', '.md', '.json',
];

export interface NewProject {
  name: string;
  snapshot: FileSnapshot;
  origin: ProjectOrigin;
  trusted: boolean;
  settings?: Partial<ProjectSettings>;
}

export async function listProjects(): Promise<ProjectMeta[]> {
  const db = await database();
  const all = await db.getAll('projects');
  return all.filter((project) => !project.deletedAt).sort((a, b) => b.openedAt - a.openedAt);
}

export async function listDeletedProjects(): Promise<ProjectMeta[]> {
  const db = await database();
  const all = await db.getAll('projects');
  return all.filter((project) => project.deletedAt).sort((a, b) => b.deletedAt! - a.deletedAt!);
}

export async function getProject(id: string): Promise<ProjectMeta | undefined> {
  return (await database()).get('projects', id);
}

export async function createProject(input: NewProject): Promise<ProjectMeta> {
  const now = Date.now();
  const id = newId();
  // Running the snapshot through the file system applies every limit and rule.
  const fs = new PersistentFs(id, input.snapshot);
  const meta: ProjectMeta = {
    id,
    name: input.name,
    createdAt: now,
    updatedAt: now,
    openedAt: now,
    origin: input.origin,
    trusted: input.trusted,
    settings: { network: false, runTarget: { type: 'auto' }, database: null, ...input.settings },
    ...describe(fs.snapshot()),
  };
  const db = await database();
  const tx = db.transaction(['projects', 'files'], 'readwrite');
  const work: Promise<unknown>[] = [tx.objectStore('projects').put(meta)];
  for (const stat of fs.walk()) {
    work.push(
      tx.objectStore('files').put({
        projectId: id,
        path: stat.path,
        kind: stat.kind,
        content: stat.kind === 'file' ? fs.read(stat.path) : '',
        mtime: now,
      }),
    );
  }
  work.push(tx.done);
  await Promise.all(work);
  return meta;
}

export async function openProject(id: string): Promise<{ meta: ProjectMeta; fs: PersistentFs }> {
  const db = await database();
  const meta = await db.get('projects', id);
  if (!meta || meta.deletedAt) throw new Error('This project doesn’t exist in this browser any more.');
  const fs = await PersistentFs.load(id);
  fs.onRemove = (tree) => void keepInBin(id, tree);
  const opened = { ...meta, openedAt: Date.now(), ...describe(fs.snapshot()) };
  await db.put('projects', opened);
  void pruneBin(id);
  return { meta: opened, fs };
}

export async function updateProject(
  id: string,
  patch: Partial<Omit<ProjectMeta, 'id'>>,
): Promise<ProjectMeta> {
  const db = await database();
  const tx = db.transaction('projects', 'readwrite');
  const meta = await tx.store.get(id);
  if (!meta) throw new Error('This project doesn’t exist in this browser any more.');
  const next = { ...meta, ...patch };
  await tx.store.put(next);
  await tx.done;
  return next;
}

/** Refreshes the numbers and the badge shown in project lists. */
export async function recordProjectStats(fs: PersistentFs): Promise<ProjectMeta> {
  return updateProject(fs.projectId, { updatedAt: Date.now(), ...describe(fs.snapshot()) });
}

export async function readProjectSnapshot(id: string): Promise<FileSnapshot> {
  return (await PersistentFs.load(id)).snapshot();
}

export async function duplicateProject(id: string): Promise<ProjectMeta> {
  const source = await getProject(id);
  if (!source) throw new Error('This project doesn’t exist in this browser any more.');
  return createProject({
    name: `${source.name} copy`,
    snapshot: await readProjectSnapshot(id),
    origin: { type: 'copy', of: source.name },
    trusted: source.trusted,
    settings: source.settings,
  });
}

/** Moves a project to the recovery bin. Nothing is erased yet. */
export async function deleteProject(id: string): Promise<void> {
  await updateProject(id, { deletedAt: Date.now() });
}

export async function restoreProject(id: string): Promise<ProjectMeta> {
  return updateProject(id, { deletedAt: undefined, openedAt: Date.now() });
}

/** Erases a project, its bin and its backups for good. */
export async function eraseProject(id: string): Promise<void> {
  const db = await database();
  const tx = db.transaction(['projects', 'files', 'bin', 'backups', 'workspaces'], 'readwrite');
  await Promise.all([
    tx.objectStore('projects').delete(id),
    tx.objectStore('files').delete(projectRange(id)),
    tx.objectStore('workspaces').delete(id),
    ...(await tx.objectStore('bin').index('project').getAllKeys(id)).map((key) => tx.objectStore('bin').delete(key)),
    ...(await tx.objectStore('backups').index('project').getAllKeys(id)).map((key) =>
      tx.objectStore('backups').delete(key),
    ),
    tx.done,
  ]);
}

/** Erases projects whose time in the bin is over. */
export async function eraseExpiredProjects(now = Date.now()): Promise<void> {
  for (const project of await listDeletedProjects()) {
    if (now - project.deletedAt! > BIN_DAYS * DAY) await eraseProject(project.id);
  }
}

export async function eraseEverything(): Promise<void> {
  const db = await database();
  const stores = ['projects', 'files', 'bin', 'backups', 'workspaces'] as const;
  const tx = db.transaction(stores, 'readwrite');
  await Promise.all([...stores.map((store) => tx.objectStore(store).clear()), tx.done]);
}

/* ----------------------------------------------------- Deleted files ----- */

const binListeners = new Set<() => void>();

export function onBinChange(listener: () => void): () => void {
  binListeners.add(listener);
  return () => binListeners.delete(listener);
}

async function keepInBin(projectId: string, tree: RemovedTree): Promise<void> {
  const bytes = sizeOf(tree.snapshot);
  if (bytes > MAX_BIN_ENTRY_BYTES) return;
  const db = await database();
  await db.put('bin', { id: newId(), projectId, deletedAt: Date.now(), bytes, ...tree });
  for (const listener of binListeners) listener();
}

export async function listBin(projectId: string): Promise<BinEntry[]> {
  const db = await database();
  const entries = await db.getAllFromIndex('bin', 'project', projectId);
  return entries.sort((a, b) => b.deletedAt - a.deletedAt);
}

/**
 * Puts deleted files back. Existing files are never overwritten: the restored
 * one gets a free name instead. Returns the path of the restored item.
 */
export async function restoreFromBin(fs: PersistentFs, entry: BinEntry): Promise<string> {
  let target = entry.path;
  for (let n = 1; fs.exists(target); n++) target = withSuffix(entry.path, n);
  const place = (path: string): string => target + path.slice(entry.path.length);
  fs.batch(() => {
    for (const dir of entry.snapshot.dirs) fs.mkdir(place(dir), { recursive: true, origin: 'restore' });
    for (const file of entry.snapshot.files) fs.writeFile(place(file.path), file.content, { origin: 'restore' });
  });
  await (await database()).delete('bin', entry.id);
  for (const listener of binListeners) listener();
  return target;
}

export async function emptyBin(projectId: string): Promise<void> {
  const db = await database();
  const tx = db.transaction('bin', 'readwrite');
  const keys = await tx.store.index('project').getAllKeys(projectId);
  await Promise.all([...keys.map((key) => tx.store.delete(key)), tx.done]);
  for (const listener of binListeners) listener();
}

async function pruneBin(projectId: string): Promise<void> {
  const db = await database();
  const oldest = Date.now() - BIN_DAYS * DAY;
  for (const entry of await db.getAllFromIndex('bin', 'project', projectId)) {
    if (entry.deletedAt < oldest) await db.delete('bin', entry.id);
  }
}

function withSuffix(path: string, n: number): string {
  const slash = path.lastIndexOf('/');
  const dot = path.lastIndexOf('.');
  const at = dot > slash + 1 ? dot : path.length;
  return `${path.slice(0, at)} (restored${n > 1 ? ` ${n}` : ''})${path.slice(at)}`;
}

/* ----------------------------------------------------------- Backups ----- */

export async function listBackups(projectId: string): Promise<Backup[]> {
  const db = await database();
  const backups = await db.getAllFromIndex('backups', 'project', projectId);
  return backups.sort((a, b) => b.createdAt - a.createdAt);
}

export async function createBackup(fs: PersistentFs, label: string, automatic = false): Promise<Backup> {
  const snapshot = fs.snapshot();
  const backup: Backup = {
    id: newId(),
    projectId: fs.projectId,
    createdAt: Date.now(),
    label,
    automatic,
    fileCount: snapshot.files.length,
    bytes: sizeOf(snapshot),
    snapshot,
  };
  const db = await database();
  await db.put('backups', backup);
  if (automatic) {
    const old = (await listBackups(fs.projectId)).filter((entry) => entry.automatic).slice(MAX_AUTOMATIC_BACKUPS);
    for (const entry of old) await db.delete('backups', entry.id);
  }
  return backup;
}

/** Brings a project back to a backup, after saving how it is right now. */
export async function restoreBackup(fs: PersistentFs, backup: Backup): Promise<void> {
  await createBackup(fs, 'Before restoring a backup', true);
  const wanted = new Set([...backup.snapshot.dirs, ...backup.snapshot.files.map((file) => file.path)]);
  fs.batch(() => {
    for (const stat of fs.walk().reverse()) {
      if (!wanted.has(stat.path) && fs.exists(stat.path)) fs.remove(stat.path, { recursive: true, origin: 'restore' });
    }
    for (const dir of backup.snapshot.dirs) fs.mkdir(dir, { recursive: true, origin: 'restore' });
    for (const file of backup.snapshot.files) fs.writeFile(file.path, file.content, { origin: 'restore' });
  });
  await fs.flush();
}

export async function deleteBackup(id: string): Promise<void> {
  await (await database()).delete('backups', id);
}

/* ----------------------------------------------- Workspace and storage --- */

export async function loadWorkspaceState(projectId: string): Promise<unknown> {
  return (await (await database()).get('workspaces', projectId))?.state;
}

export async function saveWorkspaceState(projectId: string, state: unknown): Promise<void> {
  await (await database()).put('workspaces', { projectId, state });
}

export interface StorageInfo {
  used: number | null;
  quota: number | null;
  /** The browser promised not to clear the data on its own. */
  persistent: boolean;
}

export async function storageInfo(): Promise<StorageInfo> {
  const [estimate, persistent] = await Promise.all([
    navigator.storage?.estimate?.().catch(() => undefined),
    navigator.storage?.persisted?.().catch(() => false),
  ]);
  return { used: estimate?.usage ?? null, quota: estimate?.quota ?? null, persistent: persistent ?? false };
}

export async function requestPersistence(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}

/* ----------------------------------------------------------- Helpers ----- */

function sizeOf(snapshot: FileSnapshot): number {
  return snapshot.files.reduce(
    (sum, { content }) => sum + (typeof content === 'string' ? utf8Length(content) : content.byteLength),
    0,
  );
}

function describe(snapshot: FileSnapshot): Pick<ProjectMeta, 'mainType' | 'fileCount' | 'bytes'> {
  const counts = new Map<string, number>();
  for (const { path } of snapshot.files) {
    if (isWithin(path, '/node_modules')) continue;
    const ext = extname(path);
    counts.set(ext, (counts.get(ext) ?? 0) + 1);
  }
  // A page needs script and style files, but it is still a web project.
  const isWeb = snapshot.files.some(({ path }) => path === '/index.html');
  const code = TELLING_TYPES.slice(0, -2);
  const best = code
    .filter((ext) => counts.has(ext))
    .sort((a, b) => counts.get(b)! - counts.get(a)! || code.indexOf(a) - code.indexOf(b))[0];
  const rest = TELLING_TYPES.slice(-2).find((ext) => counts.has(ext));
  return {
    mainType: isWeb ? '.html' : (best ?? rest ?? null),
    fileCount: snapshot.files.length,
    bytes: sizeOf(snapshot),
  };
}
