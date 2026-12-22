import type { PythonConfig } from '../../sandbox/workers/python/worker';
import type { LanguageEngine } from '../engine';
import type { WorkerSpec } from '../sandbox';
import { PackageProvider } from './python-packages';
import { PYTHON_FILES } from './python-files';

const WORKER: WorkerSpec = {
  id: 'python',
  source: () => import('../../sandbox/workers/python/worker.ts?sandbox'),
  assets: PYTHON_FILES,
  builds: 'python.snapshot',
  standby: 'after-run',
};

/** CPython, compiled to WebAssembly by the Pyodide project. */
export const engine: LanguageEngine = {
  async execute(run, { store, sandbox, loading }) {
    const { entry, code, args = [], cwd = '/', files, network = false, debug } = run.request;
    if (code === undefined && entry !== '' && !files.files.some(({ path }) => path === entry)) {
      return { exitCode: 2, message: `${entry} doesn’t exist.` };
    }
    run.phase('starting');
    const frame = await sandbox.prepare(WORKER, network, loading(run));
    const packages = new PackageProvider(run, store);
    const config: Omit<PythonConfig, 'stdin' | 'interactive'> = {
      entry: code === undefined && entry !== '' ? entry : null,
      code: code ?? null,
      args,
      cwd,
      files,
      network,
      debug: run.debug && debug ? { breakpoints: debug.breakpoints, stopOnEntry: debug.stopOnEntry ?? false } : null,
    };
    return run.execute(frame, WORKER.id, config, {
      onRequest(method, params) {
        if (method === 'packages') return packages.provide(params);
        throw new Error(`Unknown request: ${method}`);
      },
    });
  },
};
