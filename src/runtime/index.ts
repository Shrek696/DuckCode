import { DuckRuntimeManager } from './manager';
import type { RuntimeManager } from './types';

/** Creates the one object the rest of the app runs code with. */
export function createRuntimeManager(): RuntimeManager {
  return new DuckRuntimeManager();
}
