import { DuckRuntimeManager } from './manager';
import type { RuntimeManager, SqlSession } from './types';

/** Creates the one object the rest of the app runs code with. */
export function createRuntimeManager(): RuntimeManager {
  return new DuckRuntimeManager(() => notYet);
}

const unavailable = (): Promise<never> => Promise.reject(new Error('SQL is not available yet.'));
const notYet: SqlSession = {
  schema: unavailable,
  exportDatabase: unavailable,
  importDatabase: unavailable,
  resetDatabase: unavailable,
  onChange: () => () => undefined,
};
