import type { RunEvent } from '../../runtime/types';
import type { EngineAssets, ProgramCommand, WorkerCommand, WorkerReport } from '../protocol';
import { Outbox } from './outbox';
import { StdinQueue } from './stdin';

/**
 * What every engine worker has in common: starting up, talking to the app, and
 * closing the doors a program shouldn't find open.
 */

/** Part of every run's configuration. Engines add their own fields. */
export interface BaseConfig {
  /** Input that is available from the start. */
  stdin: string;
  /** False: stdin ends after `stdin`. True: the user can type more. */
  interactive: boolean;
}

export interface Program {
  readonly stdin: StdinQueue;
  emit(event: RunEvent): void;
  stdout(text: string): void;
  stderr(text: string): void;
  /** Start-up is over: from here on the time limit counts. */
  started(): void;
  /** Asks the trusted side for something only it can do. */
  request<T>(method: string, params: unknown): Promise<T>;
  /** Answers questions from the trusted side. */
  answer(method: string, handler: (params: never) => unknown): void;
}

export interface EngineWorker<Config extends BaseConfig> {
  /** Makes the asset announced as `builds`. No program ever runs in that worker. */
  build?(assets: EngineAssets): Promise<ArrayBuffer>;
  boot?(assets: EngineAssets): Promise<void> | void;
  /** Runs the program and returns its exit code. */
  run(program: Program, config: Config): Promise<number>;
}

interface WorkerScope {
  onmessage: ((event: MessageEvent<WorkerCommand>) => void) | null;
  postMessage(message: WorkerReport, transfer?: Transferable[]): void;
}

const scope = self as unknown as WorkerScope;

export function serveEngine<Config extends BaseConfig>(engine: EngineWorker<Config>): void {
  // Programs share this global scope. Keep our own copy before they can touch it.
  const toHost = scope.postMessage.bind(scope);
  const failed = (error: unknown): void => toHost({ type: 'failed', message: describe(error) });
  let booted: Promise<void> | undefined;

  scope.onmessage = ({ data, ports }) => {
    switch (data.type) {
      case 'build':
        engine.build!(data.assets).then((bytes) => toHost({ type: 'built', bytes }, [bytes]), failed);
        return;
      case 'boot':
        booted = Promise.resolve(engine.boot?.(data.assets));
        booted.catch(failed);
        return;
      case 'start': {
        scope.onmessage = null;
        const port = ports[0]!;
        booted?.then(() => {
          sealScope();
          return runProgram(engine, port, data.config as Config, data.outputLimit);
        }).catch(() => undefined);
      }
    }
  };
}

async function runProgram<Config extends BaseConfig>(
  engine: EngineWorker<Config>,
  port: MessagePort,
  config: Config,
  outputLimit: number,
): Promise<void> {
  const outbox = new Outbox(port.postMessage.bind(port), outputLimit);
  const post = outbox.send.bind(outbox);
  const stdin = new StdinQueue(() => post({ type: 'stdin-request' }));
  if (config.stdin) stdin.push(config.stdin);
  if (!config.interactive) stdin.end();

  const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  const handlers = new Map<string, (params: never) => unknown>();
  let nextId = 1;

  const program: Program = {
    stdin,
    emit: post,
    stdout: (text) => text && post({ type: 'stdout', text }),
    stderr: (text) => text && post({ type: 'stderr', text }),
    started: () => post({ type: 'started' }),
    request: <T>(method: string, params: unknown) =>
      new Promise<T>((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
        post({ type: 'request', id, method, params });
      }),
    answer: (method, handler) => handlers.set(method, handler),
  };

  port.onmessage = async ({ data }: MessageEvent<ProgramCommand>) => {
    switch (data.type) {
      case 'stdin':
        return stdin.push(data.text);
      case 'stdin-end':
        return stdin.end();
      case 'notify':
        handlers.get(data.method)?.(data.params as never);
        return;
      case 'response': {
        const waiter = pending.get(data.id);
        pending.delete(data.id);
        if (data.ok) waiter?.resolve(data.value);
        else waiter?.reject(new Error(String(data.value)));
        return;
      }
      case 'request':
        try {
          const handler = handlers.get(data.method);
          if (!handler) throw new Error(`Nothing answers to ${data.method}.`);
          post({ type: 'response', id: data.id, ok: true, value: await handler(data.params as never) });
        } catch (error) {
          post({ type: 'response', id: data.id, ok: false, value: describe(error) });
        }
    }
  };

  try {
    post({ type: 'end', exitCode: await engine.run(program, config) });
  } catch (error) {
    post({ type: 'end', exitCode: 1, message: describe(error) });
  }
}

/**
 * Removes what could connect this run with another one, or with the page that
 * controls it. The sandbox already blocks storage and network; these are the
 * leftovers. WebKit, for example, gives opaque origins a working `caches`.
 */
function sealScope(): void {
  const names = ['postMessage', 'importScripts', 'caches', 'indexedDB', 'BroadcastChannel', 'Worker', 'SharedWorker'];
  for (const name of names) {
    for (let object: object | null = self; object; object = Object.getPrototypeOf(object) as object | null) {
      Reflect.deleteProperty(object, name);
    }
  }
}

export function describe(error: unknown): string {
  return error instanceof Error ? error.message || error.name : String(error);
}
