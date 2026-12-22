import { RunnerFrame } from '../sandbox/runner-frame';
import type { StandbyPolicy } from '../sandbox/protocol';
import type { RuntimeFile } from './asset-source';
import type { AssetStore, LoadOptions } from './assets';
import { SharedTask } from './shared-task';

/** What the sandbox needs to run one kind of worker. */
export interface WorkerSpec {
  id: string;
  /** The bundled worker script. Loaded on first use. */
  source: () => Promise<{ default: string }>;
  assets: { id: string; source: RuntimeFile; compile?: boolean }[];
  /** See `EngineSpec.builds`. */
  builds?: string;
  standby: StandbyPolicy;
}

/**
 * Keeps the runner pages: one without network access and, only for projects that
 * were allowed to use it, one with.
 */
export class Sandbox {
  readonly #store: AssetStore;
  readonly #frames = new Map<boolean, Promise<RunnerFrame>>();
  readonly #preparing = new Map<string, SharedTask<void>>();

  constructor(store: AssetStore) {
    this.#store = store;
  }

  /** A runner page that has the worker's script and all its files. */
  async prepare(spec: WorkerSpec, network: boolean, options: LoadOptions = {}): Promise<RunnerFrame> {
    const frame = await this.#frame(network);
    if (frame.hasEngine(spec.id)) return frame;
    const key = `${spec.id}|${network}`;
    let preparing = this.#preparing.get(key);
    if (!preparing) this.#preparing.set(key, (preparing = new SharedTask()));
    await preparing.join(() => this.#install(frame, spec, options), options.signal);
    return frame;
  }

  /** Closes every page. Whatever ran in them ends. */
  reset(): void {
    for (const opening of this.#frames.values()) opening.then((frame) => frame.dispose(), () => undefined);
    this.#frames.clear();
    this.#preparing.clear();
  }

  async #frame(network: boolean): Promise<RunnerFrame> {
    const known = this.#frames.get(network);
    if (known && (await known).alive) return known;
    // Someone else may have replaced a dead page while this call was waiting.
    if (known !== this.#frames.get(network)) return this.#frame(network);
    const opening = RunnerFrame.open(network);
    this.#frames.set(network, opening);
    opening.catch(() => {
      if (this.#frames.get(network) === opening) this.#frames.delete(network);
    });
    return opening;
  }

  async #install(frame: RunnerFrame, spec: WorkerSpec, { onProgress, signal }: LoadOptions): Promise<void> {
    const missing = spec.assets.filter(({ id }) => !frame.hasAsset(id));
    const total = missing.reduce((sum, { source }) => sum + source.bytes, 0);
    const loaded = missing.map(() => 0);
    const [script, ...files] = await Promise.all([
      spec.source(),
      ...missing.map(({ source }, index) =>
        this.#store.load(source, {
          signal,
          onProgress: (bytes, _, network) => {
            loaded[index] = bytes;
            onProgress?.(loaded.reduce((sum, part) => sum + part, 0), total, network);
          },
        }),
      ),
    ]);
    missing.forEach(({ id, compile = false }, index) => frame.addAsset(id, files[index]!.buffer, compile));
    const { id, builds, standby } = spec;
    frame.addEngine({ id, source: script.default, assets: spec.assets.map((asset) => asset.id), builds, standby });
  }
}
