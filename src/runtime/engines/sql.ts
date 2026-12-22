import assets from 'virtual:runtime-assets';
import { parseSchema } from '../../sandbox/validate';
import type { SqlConfig, SqlTask } from '../../sandbox/workers/sql/worker';
import { FS_LIMITS } from '../../vfs/types';
import { assetSource } from '../asset-source';
import type { EngineServices, LanguageEngine } from '../engine';
import { Run } from '../run';
import type { WorkerSpec } from '../sandbox';
import type { AskSqlite } from '../sql-database';

const WORKER: WorkerSpec = {
  id: 'sql',
  source: () => import('../../sandbox/workers/sql/worker.ts?sandbox'),
  assets: [{ id: 'sqlite.wasm', source: assetSource(assets['sqlite.wasm']!), compile: true }],
  standby: 'eager',
};

/** For questions of the interface, which nobody would think of stopping. */
const ANSWER_TIME_MS = 30_000;

/** SQLite, compiled to WebAssembly by the sql.js project. */
export const engine: LanguageEngine = {
  async execute(run, { database, sandbox, loading }) {
    const { code, entry, files } = run.request;
    const content = files.files.find(({ path }) => path === entry)?.content;
    const sql = code ?? content;
    if (typeof sql !== 'string') return { exitCode: 1, message: `${entry} doesn’t exist or isn’t a text file.` };

    run.phase('starting');
    const frame = await sandbox.prepare(WORKER, false, loading(run));
    const task: SqlTask = { type: 'script', sql, path: code === undefined ? entry : null };
    return run.execute(frame, WORKER.id, configFor(database.imageFor(run.request), task), {
      onRequest(method, image) {
        if (method !== 'save') throw new Error(`Unknown request: ${method}`);
        if (!(image instanceof Uint8Array)) throw new Error('Expected a database.');
        if (image.length > FS_LIMITS.maxFileBytes) {
          throw new Error(`The database has grown beyond ${FS_LIMITS.maxFileBytes >> 20} MB, so the changes of this run were not kept.`);
        }
        database.save(run, image);
      },
    });
  },
};

/** Asks SQLite something outside of any run the user started. */
export function askWith({ sandbox }: EngineServices): AskSqlite {
  const ask = async (image: Uint8Array | null, task: SqlTask): Promise<unknown> => {
    const frame = await sandbox.prepare(WORKER, false);
    const run = new Run('sql', { runtime: 'sql', entry: '', files: { files: [], dirs: [] }, limits: { timeMs: ANSWER_TIME_MS } });
    let answer: unknown;
    void run
      .execute(frame, WORKER.id, configFor(image, task), { onRequest: (_, value) => void (answer = value) })
      .then(({ exitCode, message }) => run.finish(exitCode === 0 ? 'completed' : 'error', exitCode, message));
    const { reason, message } = await run.done;
    if (reason !== 'completed') throw new Error(message ?? 'SQLite could not answer.');
    if (task.type === 'schema') return parseSchema(answer);
    if (!(answer instanceof Uint8Array)) throw new Error('SQLite gave no database back.');
    return answer;
  };
  return ask as AskSqlite;
}

function configFor(database: Uint8Array | null, task: SqlTask): Omit<SqlConfig, 'stdin' | 'interactive'> {
  return { database, task };
}
