import { stat } from 'node:fs/promises';
import { rolldown, type Plugin } from 'rolldown';

export interface Bundle {
  code: string;
  /** Every file that went into it, for watching and for the cache. */
  files: string[];
}

interface CacheEntry {
  bundle: Promise<Bundle>;
  stamp: string;
}

/** `import source from './worker.ts?sandbox'` gives the bundled script as text. */
export const SANDBOX_SUFFIX = '?sandbox';

const cache = new Map<string, CacheEntry>();

/**
 * Bundles a sandbox script into one self-contained classic script.
 *
 * Sandboxed code can't import anything from the app, so unlike the rest of the
 * project it isn't left to Vite's module graph.
 */
export async function bundleScript(entry: string, minify: boolean): Promise<Bundle> {
  const key = `${entry}|${minify}`;
  const known = cache.get(key);
  if (known && known.stamp === (await stampOf((await known.bundle).files))) return known.bundle;

  const bundle = build(entry, minify);
  const { files } = await bundle;
  cache.set(key, { bundle, stamp: await stampOf(files) });
  return bundle;
}

async function build(entry: string, minify: boolean): Promise<Bundle> {
  const embedded: string[] = [];
  const input = await rolldown({
    input: entry,
    platform: 'browser',
    // Libraries that also run in Node.js. Those branches are never reached here.
    external: /^node:/,
    moduleTypes: { '.py': 'text' },
    transform: { target: 'es2023' },
    logLevel: 'warn',
    plugins: [embedScripts(minify, embedded)],
  });
  try {
    const { output } = await input.generate({ format: 'iife', minify, codeSplitting: false });
    const files = (await input.watchFiles).filter((file) => !file.endsWith(SANDBOX_SUFFIX));
    return { code: output[0].code, files: [...new Set([...files, ...embedded])] };
  } finally {
    await input.close();
  }
}

/** A sandbox script that starts a worker carries that worker's script along. */
function embedScripts(minify: boolean, files: string[]): Plugin {
  return {
    name: 'duckcode:embed-scripts',
    async resolveId(id, importer) {
      if (!id.endsWith(SANDBOX_SUFFIX)) return null;
      const target = await this.resolve(id.slice(0, -SANDBOX_SUFFIX.length), importer, { skipSelf: true });
      return target && `${target.id}${SANDBOX_SUFFIX}`;
    },
    async load(id) {
      if (!id.endsWith(SANDBOX_SUFFIX)) return null;
      const bundle = await bundleScript(id.slice(0, -SANDBOX_SUFFIX.length), minify);
      files.push(...bundle.files);
      return { code: `export default ${JSON.stringify(bundle.code)};`, moduleType: 'js' };
    },
  };
}

async function stampOf(files: string[]): Promise<string> {
  const times = await Promise.all(files.map((file) => stat(file).then((s) => s.mtimeMs, () => 0)));
  return times.join('|');
}
