import type { RuntimeAsset } from 'virtual:runtime-assets';
import type { AssetSource } from './assets';

/** Turns an entry of the build's asset list into something that can be fetched. */
export function assetSource({ url, bytes, sha256 }: RuntimeAsset): AssetSource {
  return { url: new URL(import.meta.env.BASE_URL + url, document.baseURI).href, bytes, sha256 };
}
