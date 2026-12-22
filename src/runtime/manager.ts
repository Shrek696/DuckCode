import type { Unsubscribe } from '../shared/types';
import { extname } from '../vfs/paths';
import { AssetStore, type LoadOptions } from './assets';
import { createCatalog, type CatalogEntry } from './catalog';
import { ProgramDebugger } from './debug';
import type { EngineServices } from './engine';
import { Run } from './run';
import { Sandbox } from './sandbox';
import { SqlDatabase, type AskSqlite } from './sql-database';
import type {
  RunHandle,
  RunRequest,
  RuntimeDescriptor,
  RuntimeId,
  RuntimeManager,
  RuntimeStatus,
} from './types';

/** Runs are short; showing every downloaded chunk would only cost time. */
const PROGRESS_INTERVAL_MS = 80;

export class DuckRuntimeManager implements RuntimeManager {
  readonly #store = new AssetStore(() => void this.#checkCache());
  readonly #sandbox = new Sandbox(this.#store);
  readonly #catalog = createCatalog();
  readonly #runs = new Map<string, Run>();
  readonly #statuses = new Map<RuntimeId, RuntimeStatus>();
  readonly #listeners = new Set<(status: RuntimeStatus) => void>();
  /** SQLite is only loaded when someone asks the database something. */
  readonly sql = new SqlDatabase((async (image, task) => {
    const { askWith } = await import('./engines/sql');
    return askWith(this.#services)(image, task as never);
  }) as AskSqlite);
  readonly #services: EngineServices = {
    store: this.#store,
    sandbox: this.#sandbox,
    database: this.sql,
    loading: (run) => this.#loadOptions(run),
  };
  #authorize: (request: RunRequest) => Promise<boolean> = () => Promise.resolve(true);
  #nextRun = 1;

  constructor() {
    for (const id of this.#catalog.keys()) this.#statuses.set(id, { id, state: 'not-loaded', cached: false });
    void this.#dropOldFiles().then(() => this.#checkCache());
  }

  descriptors(): RuntimeDescriptor[] {
    return [...this.#catalog.values()].map((entry) => entry.descriptor);
  }

  descriptor(id: RuntimeId): RuntimeDescriptor {
    return this.#entry(id).descriptor;
  }

  forPath(path: string): RuntimeDescriptor | null {
    const extension = extname(path);
    return this.descriptors().find(({ extensions }) => extensions.includes(extension)) ?? null;
  }

  run(request: RunRequest): RunHandle {
    const run = new Run(`run-${this.#nextRun++}`, request, (event) => {
      if (event.type === 'phase' && event.phase === 'running') this.#update(request.runtime, { state: 'ready' });
    });
    if (request.debug && this.descriptor(request.runtime).debugger) run.debug = new ProgramDebugger(run);
    this.#runs.set(run.id, run);
    void run.done.then(() => this.#runs.delete(run.id));
    void this.#execute(run);
    return run;
  }

  active(): RunHandle[] {
    return [...this.#runs.values()];
  }

  stopAll(): void {
    for (const run of this.#runs.values()) run.stop();
  }

  status(id: RuntimeId): RuntimeStatus {
    return this.#statuses.get(id) ?? { id, state: 'not-loaded', cached: false };
  }

  onStatus(listener: (status: RuntimeStatus) => void): Unsubscribe {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  async download(id: RuntimeId, signal?: AbortSignal): Promise<void> {
    const { assets } = this.#entry(id);
    const total = assets.reduce((sum, asset) => sum + asset.bytes, 0);
    const loaded = assets.map(() => 0);
    const before = this.status(id).state;
    try {
      await Promise.all(
        assets.map((asset, index) =>
          this.#store.prefetch(asset, {
            signal,
            onProgress: (bytes, _, network) => {
              loaded[index] = bytes;
              if (network) this.#update(id, { state: 'downloading', progress: { loaded: sum(loaded), total } });
            },
          }),
        ),
      );
      // Storage can be blocked. Then the files are gone again, and saying
      // "cached" would be wrong.
      const cached = await this.#store.isCached(assets);
      this.#update(id, { state: before === 'ready' ? 'ready' : 'not-loaded', cached, progress: undefined });
    } catch (error) {
      const stopped = signal?.aborted ?? false;
      this.#update(id, {
        state: stopped ? before : 'failed',
        progress: undefined,
        ...(!stopped && { error: messageOf(error) }),
      });
      throw error;
    }
  }

  async evict(id: RuntimeId): Promise<void> {
    const { assets, extras } = this.#entry(id);
    const urls = new Set(assets.map(({ url }) => url));
    await this.#store.evict((url) => urls.has(url) || (extras !== undefined && url.startsWith(extras)));
    await this.#checkCache();
  }

  setAuthorizer(authorize: (request: RunRequest) => Promise<boolean>): void {
    this.#authorize = authorize;
  }

  reset(): void {
    this.stopAll();
    this.#sandbox.reset();
    this.sql.close();
    for (const { id, state } of [...this.#statuses.values()]) {
      if (state !== 'not-loaded') this.#update(id, { state: 'not-loaded' });
    }
  }

  async #execute(run: Run): Promise<void> {
    const { runtime } = run.request;
    try {
      const entry = this.#entry(runtime);
      run.phase('authorizing');
      if (!(await this.#authorize(run.request))) {
        return run.finish('denied', 126, 'The program was not started because this project isn’t trusted yet.');
      }
      if (run.ended) return;
      const { availability } = entry.descriptor;
      if (!availability.ok) return run.finish('unavailable', 126, availability.reason);

      const { engine } = await entry.engine();
      if (this.status(runtime).state !== 'ready') this.#update(runtime, { state: 'starting' });
      const { exitCode, message } = await engine.execute(run, this.#services);
      if (exitCode === 0) run.finish('completed', 0);
      else run.finish('error', exitCode, message ?? `The program ended with exit code ${exitCode}.`);
    } catch (error) {
      if (run.ended) return;
      this.#update(runtime, { state: 'failed', error: messageOf(error) });
      run.emit({ type: 'stderr', text: `${messageOf(error)}\n` });
      run.finish('unavailable', 126, messageOf(error));
    }
  }

  #loadOptions(run: Run): LoadOptions {
    const { runtime } = run.request;
    const label = this.descriptor(runtime).name;
    let announced = false;
    let last = 0;
    return {
      signal: run.signal,
      onProgress: (loaded, total, network) => {
        if (!network && !announced) return;
        const now = performance.now();
        if (!announced) run.phase('downloading', label);
        else if (now - last < PROGRESS_INTERVAL_MS && loaded !== total) return;
        announced = true;
        last = now;
        run.emit({ type: 'progress', label, loaded, total });
        this.#update(runtime, { state: 'downloading', progress: { loaded, total } });
        if (loaded === total) this.#update(runtime, { state: 'starting', progress: undefined });
      },
    };
  }

  /** Files of earlier versions of DuckCode, which nothing refers to any more. */
  async #dropOldFiles(): Promise<void> {
    const entries = [...this.#catalog.values()];
    const urls = new Set(entries.flatMap(({ assets }) => assets.map(({ url }) => url)));
    const extras = entries.flatMap((entry) => entry.extras ?? []);
    await this.#store.evict((url) => !urls.has(url) && !extras.some((prefix) => url.startsWith(prefix)));
  }

  /** Runtimes share files, so one download or eviction can change several. */
  async #checkCache(): Promise<void> {
    for (const [id, { assets }] of this.#catalog) {
      const cached = await this.#store.isCached(assets);
      if (cached !== this.status(id).cached) this.#update(id, { cached });
    }
  }

  #update(id: RuntimeId, change: Partial<RuntimeStatus>): void {
    const { error: _, ...current } = this.status(id);
    const status: RuntimeStatus = { ...current, ...change };
    if (status.progress === undefined) delete status.progress;
    this.#statuses.set(id, status);
    for (const listener of [...this.#listeners]) listener(status);
  }

  #entry(id: RuntimeId): CatalogEntry {
    const entry = this.#catalog.get(id);
    if (!entry) throw new Error(`DuckCode can’t run ${id}.`);
    return entry;
  }
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
