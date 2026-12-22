import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { appSecurity } from './build/app-security.ts';
import { runtimeAssets } from './build/runtime-assets.ts';
import { sandboxPages } from './build/sandbox-pages.ts';

export default defineConfig({
  // Relative URLs, so the build works from any folder on any static host.
  base: './',
  plugins: [react(), sandboxPages(), runtimeAssets(), appSecurity()],
  worker: { format: 'es' },
  build: {
    target: 'es2023',
    // Monaco's TypeScript worker is large by nature and only loads on demand.
    chunkSizeWarningLimit: 8000,
  },
  server: { port: Number(process.env.PORT ?? 5173), strictPort: true },
  preview: { port: Number(process.env.PORT ?? 4173), strictPort: true },
});
