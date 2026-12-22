import type { AssetStore, LoadOptions } from './assets';
import type { ProgramEnd, Run } from './run';
import type { Sandbox } from './sandbox';
import type { SqlDatabase } from './sql-database';

/** What the runtime manager offers to a language engine. */
export interface EngineServices {
  store: AssetStore;
  sandbox: Sandbox;
  database: SqlDatabase;
  /**
   * Load options that announce a download to the user, but stay quiet when
   * everything is already in the local cache.
   */
  loading(run: Run): LoadOptions;
}

/**
 * The trusted half of a language: prepares a run, starts it in the sandbox and
 * returns how it ended. The untrusted half is a worker in src/sandbox/workers.
 */
export interface LanguageEngine {
  execute(run: Run, services: EngineServices): Promise<ProgramEnd>;
}
