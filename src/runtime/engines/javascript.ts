import type { FileSnapshot } from '../../shared/types';
import { DIGESTS, type DigestParams } from '../../sandbox/workers/javascript/crypto';
import type { JavaScriptConfig, ProjectFileReply } from '../../sandbox/workers/javascript/worker';
import { resolvePath } from '../../vfs/paths';
import { collectSources, getBundler } from '../bundler';
import type { LanguageEngine } from '../engine';
import { mimeType } from '../mime';
import type { WorkerSpec } from '../sandbox';

const WORKER: WorkerSpec = {
  id: 'javascript',
  source: () => import('../../sandbox/workers/javascript/worker.ts?sandbox'),
  assets: [],
  standby: 'eager',
};

/** JavaScript and TypeScript: bundled by esbuild, then run by the browser itself. */
export const engine: LanguageEngine = {
  async execute(run, { store, sandbox, loading }) {
    const { request } = run;
    const { code, args = [], cwd = '/', network = false } = request;
    const preparing = sandbox.prepare(WORKER, network, { signal: run.signal });
    preparing.catch(() => undefined); // Handled below. The bundler may fail first.

    run.phase('starting');
    const bundler = await getBundler(store, loading(run));
    run.phase('compiling');
    const files = collectSources(request.files);
    const entry = code === undefined ? request.entry : inlineEntry(cwd, request.runtime);
    if (code !== undefined) files.set(entry, code);
    if (!files.has(entry)) return { exitCode: 1, message: `${entry} doesn’t exist or isn’t a text file.` };

    const { output, diagnostics, report } = await bundler.bundle({ entry, files, network });
    for (const diagnostic of diagnostics) run.emit({ type: 'diagnostic', diagnostic });
    if (!output) {
      run.emit({ type: 'stderr', text: `${report}\n` });
      return { exitCode: 1, message: 'The program could not be compiled.' };
    }

    const frame = await preparing;
    const config: Omit<JavaScriptConfig, 'stdin' | 'interactive'> = { ...output, entry, args, network };
    return run.execute(frame, WORKER.id, config, {
      onRequest: (method, params) => {
        if (method === 'readFile') return readProjectFile(request.files, cwd, params);
        if (method === 'digest') return digest(params);
        throw new Error(`Unknown request: ${method}`);
      },
    });
  },
};

/** A name for code that isn't in a file, next to the files it may import. */
function inlineEntry(cwd: string, runtime: string): string {
  const name = runtime === 'typescript' ? 'inline.ts' : 'inline.js';
  return cwd === '/' ? `/${name}` : `${cwd}/${name}`;
}

/** Answers `fetch('./data.json')` from the copy of the project the run was given. */
function readProjectFile(snapshot: FileSnapshot, cwd: string, params: unknown): ProjectFileReply | null {
  const { url } = (params ?? {}) as { url?: unknown };
  if (typeof url !== 'string') return null;
  let path: string;
  try {
    path = resolvePath(decodeURI(url.replace(/^project:\/\//, '').replace(/[?#].*$/, '')), cwd);
  } catch {
    return null;
  }
  const file = snapshot.files.find((entry) => entry.path === path);
  return file ? { content: file.content, mime: mimeType(path) } : null;
}

/** Hashing for browsers that keep crypto.subtle away from sandboxed workers. */
function digest(params: unknown): Promise<ArrayBuffer> {
  const { algorithm, data } = (params ?? {}) as Partial<DigestParams>;
  const known = DIGESTS.find((name) => name === algorithm);
  if (!known || !(data instanceof Uint8Array)) throw new Error('digest() needs an algorithm and data.');
  if (!isSecureContext) throw new Error('digest() needs DuckCode to be opened over https.');
  return crypto.subtle.digest(known, data as Uint8Array<ArrayBuffer>);
}
