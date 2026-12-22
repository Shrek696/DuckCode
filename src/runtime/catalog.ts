import assets from 'virtual:runtime-assets';
import { assetSource, type RuntimeFile } from './asset-source';
import type { LanguageEngine } from './engine';
import { PACKAGES_URL } from './packages-url';
import type { RuntimeDescriptor, RuntimeId } from './types';

/**
 * Every language DuckCode can run. Adding one means an entry here, an engine in
 * ./engines and a worker in src/sandbox/workers (see docs/RUNTIMES.md).
 */
export interface CatalogEntry {
  descriptor: RuntimeDescriptor;
  assets: RuntimeFile[];
  /** Where further files come from that are only loaded on demand. */
  extras?: string;
  /** Imported when the language is used for the first time. */
  engine: () => Promise<{ engine: LanguageEngine }>;
}

const files = (...ids: string[]): RuntimeFile[] => ids.map((id) => assetSource(assets[id]!));

function define(
  descriptor: Omit<RuntimeDescriptor, 'downloadBytes' | 'availability'>,
  runtimeFiles: RuntimeFile[],
  engine: CatalogEntry['engine'],
  extras?: string,
): CatalogEntry {
  const downloadBytes = runtimeFiles.reduce((sum, file) => sum + file.bytes, 0);
  return { descriptor: { ...descriptor, downloadBytes, availability: availability() }, assets: runtimeFiles, engine, extras };
}

function availability(): RuntimeDescriptor['availability'] {
  if (typeof WebAssembly !== 'object') return { ok: false, reason: 'This browser has WebAssembly switched off.' };
  if (typeof Worker !== 'function') return { ok: false, reason: 'This browser does not support web workers.' };
  return { ok: true };
}

/** Lets a program wait for the user while the rest of the browser goes on. */
const canPause = typeof WebAssembly === 'object' && 'Suspending' in WebAssembly;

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
    define(
      {
        id: 'python',
        name: 'Python',
        engine: 'CPython 3.14 on WebAssembly (Pyodide)',
        extensions: ['.py', '.pyw'],
        languageIds: ['python'],
        command: 'python',
        stdin: canPause ? 'live' : 'upfront',
        repl: canPause,
        packages: true,
        debugger: canPause,
        limitations: [
          'Packages come from the Pyodide collection, about 290 of them. Others can’t be installed.',
          'No threads, no subprocesses, no desktop windows such as tkinter or turtle.',
          'Inside Python the project is at /project.',
        ],
      },
      files('pyodide.asm.wasm', 'pyodide.asm.mjs', 'python_stdlib.zip', 'pyodide-lock.json'),
      () => import('./engines/python'),
      PACKAGES_URL,
    ),
    define(
      {
        id: 'sql',
        name: 'SQL',
        engine: 'SQLite 3.54 on WebAssembly (sql.js)',
        extensions: ['.sql'],
        languageIds: ['sql'],
        command: 'sql',
        stdin: 'none',
        repl: false,
        packages: false,
        debugger: false,
        limitations: [
          'This is SQLite. Scripts for MySQL or PostgreSQL may need changes.',
          'A database can hold 64 MB. It is saved when a script ends, so stopping one undoes everything it did.',
          'ATTACH can’t open other files of the project, and there are no extensions such as FTS5.',
        ],
      },
      files('sqlite.wasm'),
      () => import('./engines/sql'),
    ),
  ];
  return new Map(entries.map((entry) => [entry.descriptor.id, entry]));
}
