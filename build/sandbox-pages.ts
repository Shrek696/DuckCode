import type { Plugin } from 'vite';

/** Bundles and serves the sandbox documents (runner.html, preview.html). */
export function sandboxPages(): Plugin {
  return { name: 'duckcode:sandbox-pages' };
}
