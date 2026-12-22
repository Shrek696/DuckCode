import assets from 'virtual:runtime-assets';
import type { FileSnapshot } from '../../shared/types';
import { AssetStore, type AssetSource, type LoadOptions } from '../assets';
import { assetSource } from '../asset-source';
import { SharedTask } from '../shared-task';
import { extname } from '../../vfs/paths';
import type {
  BundlerCall,
  BundlerMessage,
  BundlerReply,
  BundleRequest,
  BundleResult,
  TransformRequest,
  TransformResult,
} from './protocol';

/**
 * The app's handle on the bundler. The runner uses it to bundle programs and the
 * preview to translate TypeScript and JSX. One worker serves both.
 */
export const BUNDLER_ASSET: AssetSource = assetSource(assets['esbuild.wasm']!);

/** Files the bundler can make sense of. Everything else stays where it is. */
const SOURCE_EXTENSIONS = new Set(
  '.ts .tsx .mts .cts .js .jsx .mjs .cjs .json .txt .md .csv .sql .html .svg'.split(' '),
);
const MAX_SOURCE_CHARS = 5_000_000;

class Bundler {
  readonly #worker: Worker;
  readonly #waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  #nextId = 1;

  constructor() {
    this.#worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'bundler' });
    this.#worker.onmessage = ({ data }: MessageEvent<BundlerReply>) => {
      const waiter = this.#waiting.get(data.id);
      this.#waiting.delete(data.id);
      if (data.ok) waiter?.resolve(data.value);
      else waiter?.reject(new Error(data.error));
    };
    this.#worker.onerror = (event) => this.#fail(event.message || 'The bundler could not start.');
  }

  start(wasm: ArrayBuffer): Promise<void> {
    return this.#call({ type: 'start', wasm }, [wasm]) as Promise<void>;
  }

  bundle(request: BundleRequest): Promise<BundleResult> {
    return this.#call({ type: 'bundle', request }) as Promise<BundleResult>;
  }

  transform(request: TransformRequest): Promise<TransformResult> {
    return this.#call({ type: 'transform', request }) as Promise<TransformResult>;
  }

  #call(call: BundlerCall, transfer: Transferable[] = []): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const id = this.#nextId++;
      this.#waiting.set(id, { resolve, reject });
      this.#worker.postMessage({ id, call } satisfies BundlerMessage, transfer);
    });
  }

  #fail(message: string): void {
    current = null;
    this.#worker.terminate();
    for (const { reject } of this.#waiting.values()) reject(new Error(message));
    this.#waiting.clear();
  }
}

export type { Bundler };

let current: Bundler | null = null;
const starting = new SharedTask<Bundler>();

/** Starts the bundler on first use, downloading esbuild if it isn't cached yet. */
export async function getBundler(store: AssetStore, options: LoadOptions = {}): Promise<Bundler> {
  return current ?? starting.join(async () => {
    const wasm = await store.load(BUNDLER_ASSET, options);
    const bundler = new Bundler();
    await bundler.start(wasm.buffer);
    return (current = bundler);
  }, options.signal);
}

/** The part of a snapshot that can be imported. */
export function collectSources(snapshot: FileSnapshot): Map<string, string> {
  const sources = new Map<string, string>();
  for (const { path, content } of snapshot.files) {
    if (typeof content === 'string' && content.length <= MAX_SOURCE_CHARS && SOURCE_EXTENSIONS.has(extname(path))) {
      sources.set(path, content);
    }
  }
  return sources;
}
