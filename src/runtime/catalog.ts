import assets from 'virtual:runtime-assets';
import { assetSource } from './asset-source';
import type { AssetSource } from './assets';
import type { LanguageEngine } from './engine';
import type { RuntimeDescriptor, RuntimeId } from './types';

/**
 * Every language DuckCode can run. Adding one means an entry here, an engine in
 * ./engines and a worker in src/sandbox/workers (see docs/RUNTIMES.md).
 */
export interface CatalogEntry {
  descriptor: RuntimeDescriptor;
  assets: AssetSource[];
  /** Imported when the language is used for the first time. */
  engine: () => Promise<{ engine: LanguageEngine }>;
}

const files = (...ids: string[]): AssetSource[] => ids.map((id) => assetSource(assets[id]!));

function define(
  descriptor: Omit<RuntimeDescriptor, 'downloadBytes' | 'availability'>,
  runtimeFiles: AssetSource[],
  engine: CatalogEntry['engine'],
): CatalogEntry {
  const downloadBytes = runtimeFiles.reduce((sum, file) => sum + file.bytes, 0);
  return { descriptor: { ...descriptor, downloadBytes, availability: availability() }, assets: runtimeFiles, engine };
}

function availability(): RuntimeDescriptor['availability'] {
  if (typeof WebAssembly !== 'object') return { ok: false, reason: 'This browser has WebAssembly switched off.' };
  if (typeof Worker !== 'function') return { ok: false, reason: 'This browser does not support web workers.' };
  return { ok: true };
}

const javascript = () => import('./engines/javascript');
const SCRIPT_LIMITS = [
  'Runs on the browser’s own JavaScript engine, not on Node.js: no process, no file system module, no npm packages.',
  'There is no page, so document and window don’t exist. Open an HTML file in the preview for that.',
  'prompt() reads input given in advance. It can’t wait for the keyboard.',
];

export function createCatalog(): Map<RuntimeId, CatalogEntry> {
  const entries: CatalogEntry[] = [
    define(
      {
        id: 'javascript',
        name: 'JavaScript',
        engine: 'Your browser’s JavaScript engine, bundled with esbuild',
        extensions: ['.js', '.mjs', '.cjs', '.jsx'],
        languageIds: ['javascript'],
        command: 'run',
        stdin: 'upfront',
        repl: false,
        packages: false,
        debugger: false,
        limitations: SCRIPT_LIMITS,
      },
      files('esbuild.wasm'),
      javascript,
    ),
    define(
      {
        id: 'typescript',
        name: 'TypeScript',
        engine: 'Compiled with esbuild, run by your browser’s JavaScript engine',
        extensions: ['.ts', '.mts', '.cts', '.tsx'],
        languageIds: ['typescript'],
        command: 'run',
        stdin: 'upfront',
        repl: false,
        packages: false,
        debugger: false,
        limitations: ['Running doesn’t check types. Use tsc in the terminal or the Problems panel for that.', ...SCRIPT_LIMITS],
      },
      files('esbuild.wasm'),
      javascript,
    ),
  ];
  return new Map(entries.map((entry) => [entry.descriptor.id, entry]));
}
