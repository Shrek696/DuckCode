import { sha256 } from './sha256';

/**
 * Gets the files language engines are made of.
 *
 * Everything is checked against a known size and SHA-256 before use and then
 * kept in Cache Storage, so a runtime is downloaded once and works offline
 * afterwards.
 */
export const CACHE_NAME = 'duckcode-runtimes-v1';

export interface AssetSource {
  /** Absolute. Doubles as the cache key, so it has to contain a version. */
  url: string;
  bytes: number;
  sha256: string;
}

export interface LoadOptions {
  /** `network` is false for files that came out of the local cache. */
  onProgress?: (loaded: number, total: number, network: boolean) => void;
  signal?: AbortSignal;
}

export class AssetError extends Error {
  override readonly name = 'AssetError';
}

export class AssetStore {
  readonly #loading = new Map<string, Promise<Uint8Array<ArrayBuffer>>>();
  readonly #onChange: () => void;

  /** `onChange` is called after files were added to the cache or removed from it. */
  constructor(onChange: () => void = () => undefined) {
    this.#onChange = onChange;
  }

  /** The bytes of one file, from the cache or the network. */
  async load(source: AssetSource, options: LoadOptions = {}): Promise<Uint8Array<ArrayBuffer>> {
    const cache = await openCache();
    const hit = await cache?.match(source.url);
    if (hit) {
      const bytes = new Uint8Array(await hit.arrayBuffer());
      if (bytes.byteLength === source.bytes) {
        options.onProgress?.(source.bytes, source.bytes, false);
        return bytes;
      }
      await cache!.delete(source.url);
    }
    const bytes = await download(source, options);
    try {
      await cache?.put(source.url, new Response(bytes, { headers: { 'Content-Length': String(bytes.byteLength) } }));
      this.#onChange();
    } catch {
      // Storage is full or blocked. The runtime still works, it just isn't kept.
    }
    return bytes;
  }

  /** Fills the cache without handing out the bytes. Joins a running download. */
  async prefetch(source: AssetSource, options: LoadOptions = {}): Promise<void> {
    if (await this.isCached([source])) return options.onProgress?.(source.bytes, source.bytes, false);
    let loading = this.#loading.get(source.url);
    if (!loading) {
      loading = this.load(source, options).finally(() => this.#loading.delete(source.url));
      this.#loading.set(source.url, loading);
    }
    await loading;
  }

  async isCached(sources: readonly AssetSource[]): Promise<boolean> {
    const cache = await openCache();
    if (!cache) return false;
    const hits = await Promise.all(sources.map((source) => cache.match(source.url)));
    return hits.every((hit) => hit !== undefined);
  }

  async evict(sources: readonly AssetSource[]): Promise<void> {
    const cache = await openCache();
    await Promise.all(sources.map((source) => cache?.delete(source.url)));
    this.#onChange();
  }

  /** Drops files of earlier versions that nothing refers to any more. */
  async prune(isCurrent: (url: string) => boolean): Promise<void> {
    const cache = await openCache();
    for (const request of (await cache?.keys()) ?? []) {
      if (!isCurrent(request.url)) await cache!.delete(request);
    }
  }
}

/** Null where Cache Storage is missing (plain http) or blocked by the browser. */
async function openCache(): Promise<Cache | null> {
  try {
    return (await globalThis.caches?.open(CACHE_NAME)) ?? null;
  } catch {
    return null;
  }
}

async function download(source: AssetSource, { onProgress, signal }: LoadOptions): Promise<Uint8Array<ArrayBuffer>> {
  const name = source.url.slice(source.url.lastIndexOf('/') + 1);
  let response: Response;
  onProgress?.(0, source.bytes, true);
  try {
    response = await fetch(source.url, { signal, credentials: 'omit' });
  } catch (error) {
    signal?.throwIfAborted();
    throw new AssetError(`${name} couldn’t be downloaded. Check your connection and try again.`, { cause: error });
  }
  if (!response.ok || !response.body) {
    throw new AssetError(`${name} couldn’t be downloaded: ${new URL(source.url).host} answered with ${response.status}.`);
  }

  const damaged = (): AssetError =>
    new AssetError(`${name} arrived damaged and was not used. Try again, or check the files of this DuckCode installation.`);
  const bytes = new Uint8Array(source.bytes);
  let loaded = 0;
  try {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (loaded + value.byteLength > bytes.byteLength) {
        void reader.cancel();
        throw damaged();
      }
      bytes.set(value, loaded);
      loaded += value.byteLength;
      onProgress?.(loaded, source.bytes, true);
    }
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof AssetError) throw error;
    throw new AssetError(`The download of ${name} was interrupted. Try again.`, { cause: error });
  }
  if (loaded !== source.bytes || (await sha256(bytes)) !== source.sha256) throw damaged();
  return bytes;
}
