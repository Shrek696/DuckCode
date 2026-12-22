import type { ProjectFs } from '../vfs/types';
import type { FileMatches, SearchQuery } from './engine';
import type { SearchCommand, SearchReply } from './search.worker';

/** Bigger files are data, not code. They are left out of the search. */
const MAX_FILE_BYTES = 4 * 1024 * 1024;
/** After this long a search is considered stuck and is ended. */
const TIMEOUT_MS = 10_000;

export interface SearchListener {
  found(files: FileMatches[]): void;
  done(summary: { files: number; matches: number; limited: boolean; ms: number }): void;
  failed(message: string): void;
}

/** Searches one project. Newer searches replace older ones. */
export class SearchClient {
  readonly #fs: ProjectFs;
  readonly #unsubscribe: () => void;
  #worker: Worker | null = null;
  #changed = new Set<string>();
  #removed = new Set<string>();
  #synced = false;
  #nextId = 1;
  #current: { id: number; listener: SearchListener } | null = null;
  #replacing = new Map<number, { resolve(files: [string, string][]): void; reject(error: Error): void }>();
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(fs: ProjectFs) {
    this.#fs = fs;
    this.#unsubscribe = fs.subscribe((events) => {
      if (!this.#synced) return;
      for (const event of events) {
        if (event.type === 'move') {
          this.#forget(event.from);
          this.#remember(event.path);
        } else if (event.type === 'delete') {
          this.#forget(event.path);
        } else if (event.kind === 'file') {
          this.#remember(event.path);
        }
      }
    });
  }

  search(query: SearchQuery, listener: SearchListener): void {
    this.cancel();
    const id = this.#nextId++;
    this.#current = { id, listener };
    this.#send({ type: 'search', id, query });
    this.#timer = setTimeout(() => {
      this.#restart();
      this.#current = null;
      listener.failed('This took too long and was stopped. Try a simpler pattern.');
    }, TIMEOUT_MS);
  }

  /** New contents of the files in which something was replaced. Nothing is written yet. */
  replace(query: SearchQuery, replacement: string, targets: [string, number[]][]): Promise<[string, string][]> {
    return new Promise((resolve, reject) => {
      const id = this.#nextId++;
      this.#replacing.set(id, { resolve, reject });
      this.#send({ type: 'replace', id, query, replacement, targets });
    });
  }

  /** The worker can't be interrupted, so a search that is still running costs a restart. */
  cancel(): void {
    clearTimeout(this.#timer);
    if (this.#current) this.#restart();
    this.#current = null;
  }

  dispose(): void {
    this.cancel();
    this.#unsubscribe();
    this.#restart();
  }

  #send(command: SearchCommand): void {
    if (!this.#worker) {
      this.#worker = new Worker(new URL('./search.worker.ts', import.meta.url), { type: 'module', name: 'search' });
      this.#worker.onmessage = ({ data }: MessageEvent<SearchReply>) => this.#receive(data);
      this.#synced = false;
    }
    this.#sync(this.#worker);
    this.#worker.postMessage(command);
  }

  /** Only what changed since the last search travels to the worker. */
  #sync(worker: Worker): void {
    const paths = this.#synced ? [...this.#changed] : this.#fs.walk().map((stat) => stat.path);
    const changed: [string, string][] = [];
    for (const path of paths) {
      const stat = this.#fs.stat(path);
      if (stat?.kind === 'file' && !stat.binary && stat.size <= MAX_FILE_BYTES) changed.push([path, this.#fs.readText(path)]);
    }
    if (!this.#synced || changed.length > 0 || this.#removed.size > 0) {
      worker.postMessage({ type: 'sync', reset: !this.#synced, changed, removed: [...this.#removed] } satisfies SearchCommand);
    }
    this.#synced = true;
    this.#changed.clear();
    this.#removed.clear();
  }

  #receive(reply: SearchReply): void {
    if (reply.type === 'replaced' || (reply.type === 'failed' && this.#replacing.has(reply.id))) {
      const waiter = this.#replacing.get(reply.id);
      this.#replacing.delete(reply.id);
      if (reply.type === 'replaced') waiter?.resolve(reply.files);
      else waiter?.reject(new Error(reply.message));
      return;
    }
    if (reply.id !== this.#current?.id) return;
    const { listener } = this.#current;
    if (reply.type === 'found') return listener.found(reply.files);
    clearTimeout(this.#timer);
    this.#current = null;
    if (reply.type === 'done') listener.done(reply);
    else listener.failed(reply.message);
  }

  #restart(): void {
    this.#worker?.terminate();
    this.#worker = null;
    this.#synced = false;
    this.#changed.clear();
    this.#removed.clear();
    for (const { reject } of this.#replacing.values()) reject(new Error('The search was stopped.'));
    this.#replacing.clear();
  }

  #remember(path: string): void {
    const add = (file: string): void => {
      this.#removed.delete(file);
      this.#changed.add(file);
    };
    if (this.#fs.stat(path)?.kind === 'dir') {
      for (const stat of this.#fs.walk(path)) if (stat.kind === 'file') add(stat.path);
    } else {
      add(path);
    }
  }

  /** What was below a folder isn't known any more, so the worker starts over. */
  #forget(path: string): void {
    this.#changed.delete(path);
    this.#removed.add(path);
    if (!/\.[^/]+$/.test(path)) this.#synced = false;
  }
}
