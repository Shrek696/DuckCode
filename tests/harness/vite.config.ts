import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { appSecurity } from '../../build/app-security.ts';
import { runtimeAssets } from '../../build/runtime-assets.ts';
import { sandboxPages } from '../../build/sandbox-pages.ts';

/** Same plugins and settings as the app, without the interface. */
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: './',
  plugins: [sandboxPages(), runtimeAssets(), appSecurity()],
  worker: { format: 'es' },
  build: {
    target: 'es2023',
    outDir: fileURLToPath(new URL('../../dist-harness', import.meta.url)),
    emptyOutDir: true,
    reportCompressedSize: false,
  },
  server: { port: 5183, strictPort: true },
  preview: { port: 4183, strictPort: true },
});
