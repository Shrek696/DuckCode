import './classic';
import { loadPyodide, type PyodideAPI, type PyodideConfig } from 'pyodide';
import { canonicalName } from '../../../runtime/python-names';
import type { EngineAssets } from '../../protocol';
import debuggerPy from './debugger.py';
import duckcodePy from './duckcode.py';
import figuresPy from './figures.py';

export type { PyodideAPI };

/** Never requested. The sandbox answers these addresses itself, see `withFiles`. */
const FILES = 'https://pyodide.invalid/';

export type Packages = Record<string, Uint8Array<ArrayBuffer>>;

/**
 * Starts an interpreter, runs our own set-up in it and takes a picture of its
 * memory. Starting from that picture takes a fraction of the time.
 */
export async function makeSnapshot(assets: EngineAssets): Promise<ArrayBuffer> {
  const python = await load(assets, { _makeSnapshot: true });
  addModules(python);
  // Also reads the popular modules of the standard library, see duckcode.py.
  python.runPython('import _duckcode');
  const { buffer, byteOffset, byteLength } = python.makeMemorySnapshot();
  return (buffer as ArrayBuffer).slice(byteOffset, byteOffset + byteLength);
}

/** Starts a fresh interpreter for one program. */
export async function startPython(assets: EngineAssets): Promise<PyodideAPI> {
  const snapshot = assets['python.snapshot'] as ArrayBuffer | undefined;
  const python = await load(assets, snapshot ? { _loadSnapshot: snapshot } : {});
  addModules(python);
  return python;
}

async function load(assets: EngineAssets, options: PyodideConfig): Promise<PyodideAPI> {
  const script = URL.createObjectURL(new Blob([assets['pyodide.asm.mjs'] as ArrayBuffer], { type: 'text/javascript' }));
  const { default: createPyodideModule } = (await import(/* @vite-ignore */ script)) as {
    default: NonNullable<PyodideConfig['createPyodideModule']>;
  };
  URL.revokeObjectURL(script);

  // The loader insists on streaming the engine from the network. It is here
  // already, compiled once and shared by all runs.
  const engine = assets['pyodide.asm.wasm'] as WebAssembly.Module;
  const { instantiateStreaming } = WebAssembly;
  WebAssembly.instantiateStreaming = async (_, imports) => ({
    module: engine,
    instance: await WebAssembly.instantiate(engine, imports),
  });
  const files = {
    'pyodide.asm.wasm': new Uint8Array(),
    'python_stdlib.zip': new Uint8Array(assets['python_stdlib.zip'] as ArrayBuffer),
  };
  try {
    return await withFiles(files, () =>
      loadPyodide({
        createPyodideModule,
        indexURL: FILES,
        packageBaseUrl: FILES,
        lockFileContents: new TextDecoder().decode(assets['pyodide-lock.json'] as ArrayBuffer),
        ...options,
      }),
    );
  } finally {
    WebAssembly.instantiateStreaming = instantiateStreaming;
  }
}

function addModules(python: PyodideAPI): void {
  const folder = python.runPython('import site; site.getsitepackages()[0]') as string;
  python.FS.writeFile(`${folder}/_duckcode.py`, duckcodePy);
  python.FS.writeFile(`${folder}/_duckcode_debugger.py`, debuggerPy);
  python.FS.writeFile(`${folder}/_duckcode_figures.py`, figuresPy);
}

/** Unpacks packages the app has downloaded and checked. */
export async function installPackages(python: PyodideAPI, names: string[], files: Packages): Promise<void> {
  const problems: string[] = [];
  await withFiles(files, () =>
    python.loadPackage(names, {
      messageCallback: () => undefined,
      errorCallback: (message) => problems.push(message),
      checkIntegrity: false,
    }),
  );
  const installed = new Set(Object.keys(python.loadedPackages).map(canonicalName));
  const missing = names.filter((name) => !installed.has(canonicalName(name)));
  if (missing.length > 0) throw new Error(`${missing.join(', ')} couldn’t be installed. ${problems.join(' ')}`.trim());
}

/** Lets Pyodide's `fetch` calls find files that are already here. */
async function withFiles<T>(files: Record<string, Uint8Array<ArrayBuffer>>, work: () => Promise<T>): Promise<T> {
  const { fetch } = self;
  self.fetch = (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith(FILES)) return fetch.call(self, input, init);
    const file = files[url.slice(FILES.length)];
    return Promise.resolve(file ? new Response(file) : new Response(null, { status: 404 }));
  };
  try {
    return await work();
  } finally {
    self.fetch = fetch;
  }
}
