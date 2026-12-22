import type { FileSnapshot, Unsubscribe } from '../shared/types';
import { database, isQuotaError, projectRange, treeRange } from './db';
import { MemoryFs } from './memory-fs';
import { resolvePath } from './paths';
import type { FileKind, FsEvent, MutateOptions } from './types';

export type SaveState = 'saved' | 'saving' | 'failed';

export interface SaveStatus {
  state: SaveState;
  /** Why saving failed, for the user. */
  problem?: string;
}

/** What `remove` took away, so the project layer can keep it for recovery. */
export interface RemovedTree {
  path: string;
  kind: FileKind;
  snapshot: FileSnapshot;
}

const WRITE_DELAY = 250;

/**
 * The in-memory file system plus write-behind persistence.
 *
 * Changes are collected as "this subtree is gone" and "this path changed" and
 * committed in one transaction, so storage never holds half of an operation.
 */
export class PersistentFs extends MemoryFs {
  onRemove: ((tree: RemovedTree) => void) | null = null;

  #removedTrees: string[] = [];
  #dirty = new Set<string>();
  #timer: ReturnType<typeof setTimeout> | null = null;
  #writing: Promise<void> | null = null;
  #status: SaveStatus = { state: 'saved' };
  #statusListeners = new Set<(status: SaveStatus) => void>();
  #closed = false;

  constructor(projectId: string, initial?: FileSnapshot) {
    super(projectId, initial);
    this.subscribe((events) => this.#collect(events));
  }

  static async load(projectId: string): Promise<PersistentFs> {
    const db = await database();
    const rows = await db.getAll('files', projectRange(projectId));
    const snapshot: FileSnapshot = { files: [], dirs: [] };
    for (const row of rows) {
      if (row.kind === 'dir') snapshot.dirs.push(row.path);
      else snapshot.files.push({ path: row.path, content: row.content });
    }
    return new PersistentFs(projectId, snapshot);
  }

  get saveStatus(): SaveStatus {
    return this.#status;
  }

  onSaveStatus(listener: (status: SaveStatus) => void): Unsubscribe {
    this.#statusListeners.add(listener);
    return () => this.#statusListeners.delete(listener);
  }

  override remove(input: string, options: MutateOptions & { recursive?: boolean } = {}): void {
    const path = resolvePath(input);
    const stat = this.stat(path);
    const tree: RemovedTree | null =
      stat && this.onRemove && options.origin !== 'restore'
        ? { path, kind: stat.kind, snapshot: this.#copyTree(path, stat.kind) }
        : null;
    super.remove(path, options);
    if (tree) this.onRemove?.(tree);
  }

  /** Resolves once everything changed so far is committed. */
  override async flush(): Promise<void> {
    if (this.#timer) {
      clearTimeout(this.#timer);
      this.#timer = null;
    }
    // A write may be running with older changes. Wait, then write what's left.
    while (this.#writing) await this.#writing;
    if (this.#dirty.size > 0 || this.#removedTrees.length > 0) {
      this.#writing = this.#write().finally(() => {
        this.#writing = null;
      });
      await this.#writing;
    }
  }

  async close(): Promise<void> {
    await this.flush();
    this.#closed = true;
    this.#statusListeners.clear();
  }

  #copyTree(path: string, kind: FileKind): FileSnapshot {
    if (kind === 'file') return { files: [{ path, content: this.read(path) }], dirs: [] };
    const tree: FileSnapshot = { files: [], dirs: [path] };
    for (const stat of this.walk(path)) {
      if (stat.kind === 'dir') tree.dirs.push(stat.path);
      else tree.files.push({ path: stat.path, content: this.read(stat.path) });
    }
    return tree;
  }

  #collect(events: FsEvent[]): void {
    for (const event of events) {
      if (event.type === 'delete') {
        this.#removedTrees.push(event.path);
      } else if (event.type === 'move') {
        this.#removedTrees.push(event.from);
        this.#dirty.add(event.path);
        if (event.kind === 'dir' && this.exists(event.path)) {
          for (const stat of this.walk(event.path)) this.#dirty.add(stat.path);
        }
      } else {
        this.#dirty.add(event.path);
      }
    }
    this.#setStatus({ state: 'saving' });
    this.#timer ??= setTimeout(() => {
      this.#timer = null;
      void this.flush();
    }, WRITE_DELAY);
  }

  async #write(): Promise<void> {
    if (this.#closed) return;
    const removed = this.#removedTrees;
    const dirty = this.#dirty;
    this.#removedTrees = [];
    this.#dirty = new Set();
    try {
      const db = await database();
      const tx = db.transaction('files', 'readwrite', { durability: 'relaxed' });
      const work: Promise<unknown>[] = [];
      for (const path of removed) {
        work.push(tx.store.delete([this.projectId, path]));
        work.push(tx.store.delete(treeRange(this.projectId, path)));
      }
      for (const path of dirty) {
        const stat = this.stat(path);
        if (!stat) continue;
        work.push(
          tx.store.put({
            projectId: this.projectId,
            path,
            kind: stat.kind,
            content: stat.kind === 'file' ? this.read(path) : '',
            mtime: stat.mtime,
          }),
        );
      }
      work.push(tx.done);
      await Promise.all(work);
      if (this.#dirty.size === 0 && this.#removedTrees.length === 0) this.#setStatus({ state: 'saved' });
    } catch (error) {
      // Nothing is lost: it stays in memory and in the queue for the next try.
      this.#removedTrees = [...removed, ...this.#removedTrees];
      for (const path of dirty) this.#dirty.add(path);
      this.#setStatus({
        state: 'failed',
        problem: isQuotaError(error)
          ? 'The browser’s storage is full. Export the project, then free some space.'
          : 'The browser refused to store the changes. Export the project to keep a copy.',
      });
    }
  }

  #setStatus(status: SaveStatus): void {
    if (this.#status.state === status.state && this.#status.problem === status.problem) return;
    this.#status = status;
    for (const listener of [...this.#statusListeners]) listener(status);
  }
}
