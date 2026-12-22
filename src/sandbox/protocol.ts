import type { RunEvent } from '../runtime/types';

/**
 * Everything that crosses the sandbox boundary.
 *
 *   app ──HostCommand──► runner page ──► starts and terminates workers
 *   app ◄──ProgramMessage[]── relay worker ◄──ProgramMessage[]── program worker
 *   app ──ProgramCommand──► relay worker ──► program worker
 *
 * The app creates every port itself and hands one end over. Whatever comes back
 * is untrusted and goes through `parseHostEvent` or `parseProgramMessage`
 * (see validate.ts) before anything looks at it.
 */
export const PROTOCOL_VERSION = 1;

/** Posted once to the sandboxed window, together with a MessagePort. */
export interface ConnectMessage {
  duckcode: 'connect';
  version: number;
}

export function isConnectMessage(value: unknown): value is ConnectMessage {
  if (typeof value !== 'object' || value === null) return false;
  const message = value as Partial<ConnectMessage>;
  return message.duckcode === 'connect' && message.version === PROTOCOL_VERSION;
}

/* ---------------------------------------------------- app ↔ runner page --- */

export type StandbyPolicy =
  /** Start the next worker as soon as one is taken. For light engines. */
  | 'eager'
  /** Start the next worker when the current run is over. For heavy ones. */
  | 'after-run'
  /** Never start one in advance. */
  | 'none';

export interface EngineSpec {
  id: string;
  /** The worker script. */
  source: string;
  /** Ids of the assets the worker is started with. */
  assets: string[];
  /**
   * Id of one more asset, which the engine makes from the others in a worker of
   * its own: a memory snapshot, for example, that makes every start faster.
   */
  builds?: string;
  standby: StandbyPolicy;
}

export type HostCommand =
  /** Bytes an engine needs. `compile` turns them into a WebAssembly.Module once. */
  | { type: 'asset'; id: string; bytes: ArrayBuffer; compile: boolean }
  | ({ type: 'engine' } & EngineSpec)
  /** Hands a worker the run's configuration. Comes with the program's port. */
  | { type: 'start'; run: number; engine: string; config: unknown; outputLimit: number }
  | { type: 'kill'; run: number }
  | { type: 'ping'; id: number };

export type HostEvent =
  | { type: 'ready' }
  | { type: 'pong'; id: number }
  | { type: 'killed'; run: number }
  /** The engine's worker died before or while running. */
  | { type: 'crashed'; run: number; message: string };

/* --------------------------------------------------------- app ↔ program --- */

export type ProgramMessage =
  | RunEvent
  /** The engine is up and the program starts now. */
  | { type: 'started' }
  | { type: 'end'; exitCode: number; message?: string }
  /** The program printed more than the run allows. Nothing follows. */
  | { type: 'output-limit' }
  | { type: 'request'; id: number; method: string; params: unknown }
  | { type: 'response'; id: number; ok: boolean; value: unknown };

export type ProgramCommand =
  | { type: 'stdin'; text: string }
  | { type: 'stdin-end' }
  | { type: 'notify'; method: string; params: unknown }
  | { type: 'request'; id: number; method: string; params: unknown }
  | { type: 'response'; id: number; ok: boolean; value: unknown };

/* -------------------------------------------- runner page ↔ its workers --- */

export type EngineAsset = ArrayBuffer | WebAssembly.Module;

/** By id. What the engine builds itself is missing when that didn't work. */
export type EngineAssets = Record<string, EngineAsset | undefined>;

export type WorkerCommand =
  /** Make the asset the engine builds. The worker is thrown away afterwards. */
  | { type: 'build'; assets: EngineAssets }
  /** Get ready for a program. */
  | { type: 'boot'; assets: EngineAssets }
  /** Comes with the program's port. */
  | { type: 'start'; config: unknown; outputLimit: number };

/** The only things a worker may tell the page directly. Programs can't. */
export type WorkerReport = { type: 'built'; bytes: ArrayBuffer } | { type: 'failed'; message: string };

/** To the relay worker, with two ports: the program's and the app's. */
export interface RelayLink {
  type: 'link';
  outputLimit: number;
}
