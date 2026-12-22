import { createHash } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

const MODULE_ID = 'virtual:runtime-assets';
const PREFIX = 'runtimes/';
const nodeModules = fileURLToPath(new URL('../node_modules/', import.meta.url));

/** npm package → the files of it that a runtime needs, as asset id → path. */
const PACKAGES: Record<string, Record<string, string>> = {
  'esbuild-wasm': { 'esbuild.wasm': 'esbuild.wasm' },
};

interface Asset {
  id: string;
  /** Below the site root, with the version in it, so it can be cached forever. */
  url: string;
  file: string;
}

function listAssets(): Asset[] {
  return Object.entries(PACKAGES).flatMap(([name, files]) => {
    const manifest = JSON.parse(readFileSync(join(nodeModules, name, 'package.json'), 'utf8')) as {
      version: string;
    };
    const folder = `${name.replace(/^@/, '').replace('/', '-')}-${manifest.version}`;
    return Object.entries(files).map(([id, path]) => ({
      id,
      url: `${PREFIX}${folder}/${id}`,
      file: join(nodeModules, name, path),
    }));
  });
}

/**
 * Serves the language runtimes from node_modules under `runtimes/`, and tells
 * the app their exact size and SHA-256 through `virtual:runtime-assets`. The app
 * checks every download against it, so a truncated file or a host that answers
 * with its 404 page is reported instead of crashing an engine.
 */
export function runtimeAssets(): Plugin {
  const assets = listAssets();
  return {
    name: 'duckcode:runtime-assets',

    resolveId(id) {
      return id === MODULE_ID ? `\0${MODULE_ID}` : null;
    },

    async load(id) {
      if (id !== `\0${MODULE_ID}`) return null;
      const entries = await Promise.all(
        assets.map(async ({ id: asset, url, file }) => {
          const content = await readFile(file);
          const sha256 = createHash('sha256').update(content).digest('hex');
          return [asset, { url, bytes: content.byteLength, sha256 }];
        }),
      );
      return `export default ${JSON.stringify(Object.fromEntries(entries))};`;
    },

    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = (request.url ?? '').split('?')[0]!;
        const asset = assets.find(({ url }) => path.endsWith(`/${url}`));
        if (!asset) return next();
        response.setHeader('Content-Type', contentType(asset.id));
        createReadStream(asset.file).on('error', next).pipe(response);
      });
    },

    // Copied, not emitted: the bundler would hold them in memory and gzip
    // more than a hundred megabytes for its size report.
    async writeBundle(options) {
      await Promise.all(
        assets.map(async ({ url, file }) => {
          const target = join(options.dir!, url);
          await mkdir(dirname(target), { recursive: true });
          await copyFile(file, target);
        }),
      );
    },
  };
}

function contentType(id: string): string {
  if (id.endsWith('.wasm')) return 'application/wasm';
  if (id.endsWith('.json')) return 'application/json';
  if (id.endsWith('.mjs') || id.endsWith('.js')) return 'text/javascript';
  return 'application/octet-stream';
}
