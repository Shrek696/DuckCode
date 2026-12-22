import type { RuntimeAsset } from 'virtual:runtime-assets';
import type { AssetSource } from './assets';

/** Part of DuckCode itself, so its size is known. */
export type RuntimeFile = AssetSource & { bytes: number };

/** Turns an entry of the build's asset list into something that can be fetched. */
export function assetSource({ url, bytes, sha256 }: RuntimeAsset): RuntimeFile {
  return { url: new URL(import.meta.env.BASE_URL + url, document.baseURI).href, bytes, sha256 };
}
