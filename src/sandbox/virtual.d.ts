/** Provided by build/runtime-assets.ts. */
declare module 'virtual:runtime-assets' {
  export interface RuntimeAsset {
    /** Relative to the site root. */
    url: string;
    bytes: number;
    sha256: string;
  }
  const assets: Record<string, RuntimeAsset>;
  export default assets;
}

/** Provided by build/sandbox-pages.ts: the script, bundled, as text. */
declare module '*?sandbox' {
  const source: string;
  export default source;
}

declare module '*.py' {
  const source: string;
  export default source;
}
