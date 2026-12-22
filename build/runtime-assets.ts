import type { Plugin } from 'vite';

/** Serves the language runtimes from node_modules under /runtimes/. */
export function runtimeAssets(): Plugin {
  return { name: 'duckcode:runtime-assets' };
}
