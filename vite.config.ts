import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { appSecurity } from './build/app-security.ts';
import { runtimeAssets } from './build/runtime-assets.ts';
import { sandboxPages } from './build/sandbox-pages.ts';

/**
 * Monaco's language services share a helper that imports every editor feature
 * there is. They load after the first editor was created, when it is too late to
 * register a service, so the next editor would fail to start. The helper loses
 * its list, and src/editor/monaco.ts decides alone which features there are.
 */
const leanMonaco: Plugin = {
  name: 'duckcode:lean-monaco',
  transform: {
    filter: { id: /monaco-editor[\\/]esm[\\/]vs[\\/]internal[\\/]common[\\/]workers\.js/ },
    handler: (code) => ({ code: code.replace(/^import '[^']+';$/gm, ''), map: null }),
  },
};

export default defineConfig({
  // Relative URLs, so the build works from any folder on any static host.
  base: './',
  plugins: [react(), leanMonaco, sandboxPages(), runtimeAssets(), appSecurity()],
  worker: { format: 'es' },
  // Monaco comes in many small modules that are imported lazily. Preparing them
  // up front keeps the development server from reloading the page later.
  optimizeDeps: {
    include: [
      'monaco-editor/editor/editor.api.js',
      'monaco-editor/editor/contrib/suggest/browser/suggestController.js',
      'monaco-editor/features/*/register.js',
      'monaco-editor/languages/definitions/*/*.js',
      'monaco-editor/languages/features/*/register.js',
      'monaco-editor/languages/features/typescript/tsMode.js',
      '@shikijs/langs/*',
    ],
    rolldownOptions: { plugins: [leanMonaco] },
  },
  build: {
    target: 'es2023',
    // Monaco's TypeScript worker is large by nature and only loads on demand.
    chunkSizeWarningLimit: 8000,
  },
  server: {
    port: Number(process.env.PORT ?? 5173),
    strictPort: true,
    // Builds and test reports in the project folder are none of its business.
    watch: { ignored: ['**/dist*/**', '**/test-results/**', '**/playwright-report/**'] },
  },
  preview: { port: Number(process.env.PORT ?? 4173), strictPort: true },
});
