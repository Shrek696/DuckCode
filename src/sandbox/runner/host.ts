import relaySource from './relay.ts?sandbox';
import {
  isConnectMessage,
  type EngineAsset,
  type EngineSpec,
  type HostCommand,
  type HostEvent,
  type RelayLink,
  type WorkerCommand,
  type WorkerReport,
} from '../protocol';

/**
 * The script of runner.html, the page that runs programs.
 *
 * It lives in an opaque origin without network access and never evaluates
 * anything itself: programs only ever run in the workers it starts, one fresh
 * worker per run. That keeps this page responsive, so it can always terminate
 * them.
 */

interface Engine extends EngineSpec {
  url: string;
}

interface EngineWorker {
  worker: Worker;
  /** Resolves once the worker has been given its files. Never rejects. */
  supplied: Promise<void>;
}

function start(port: MessagePort): void {
  const assets = new Map<string, Promise<EngineAsset | undefined>>();
  const engines = new Map<string, Engine>();
  const waiting = new Map<string, EngineWorker>();
  const running = new Map<number, { worker: Worker; engine: Engine }>();
  const relay = new Worker(scriptUrl(relaySource));

  const send = (event: HostEvent): void => port.postMessage(event);

  /** Starts a worker and passes it the files it needs for the task. */
  function supply(
    engine: Engine,
    task: 'build' | 'boot',
    listener: { failed(message: string): void; built?(bytes: ArrayBuffer): void },
  ): EngineWorker {
    const worker = new Worker(engine.url);
    const ids = task === 'boot' && engine.builds ? [...engine.assets, engine.builds] : engine.assets;
    const wanted = ids.map((id) => assets.get(id) ?? Promise.reject(new Error(`${id} is missing.`)));
    const supplied = Promise.all(wanted).then(
      (loaded) => {
        const files = Object.fromEntries(ids.map((id, index) => [id, loaded[index]]));
        worker.postMessage({ type: task, assets: files } satisfies WorkerCommand);
      },
      (error: unknown) => listener.failed(messageOf(error)),
    );
    worker.onmessage = ({ data }: MessageEvent<Partial<WorkerReport> | null>) => {
      if (data?.type === 'built' && listener.built) return listener.built(data.bytes!);
      // Programs talk through their own port. If this isn't a failed start, a
      // program found a way around the kernel.
      listener.failed(data?.type === 'failed' ? String(data.message) : 'The program broke out of its channel.');
    };
    worker.onmessageerror = () => listener.failed('The engine’s files could not be handed over.');
    worker.onerror = (event) => {
      event.preventDefault();
      listener.failed(event.message || 'The engine could not start.');
    };
    return { worker, supplied };
  }

  function spawn(engine: Engine): EngineWorker {
    const spawned = supply(engine, 'boot', { failed: (message) => fail(spawned.worker, message) });
    return spawned;
  }

  /** Lets an engine make its extra asset. It has to do without it if that fails. */
  function build(engine: Engine): Promise<ArrayBuffer | undefined> {
    return new Promise((resolve) => {
      const done = (bytes?: ArrayBuffer): void => {
        worker.terminate();
        resolve(bytes);
      };
      const { worker } = supply(engine, 'build', { built: done, failed: () => done() });
    });
  }

  function fail(worker: Worker, message: string): void {
    worker.terminate();
    for (const [id, candidate] of waiting) if (candidate.worker === worker) waiting.delete(id);
    for (const [run, entry] of running) {
      if (entry.worker !== worker) continue;
      running.delete(run);
      send({ type: 'crashed', run, message });
    }
  }

  function prepare(engine: Engine): void {
    if (!waiting.has(engine.id)) waiting.set(engine.id, spawn(engine));
  }

  port.onmessage = ({ data, ports }: MessageEvent<HostCommand>) => {
    switch (data.type) {
      case 'asset':
        assets.set(data.id, data.compile ? WebAssembly.compile(data.bytes) : Promise.resolve(data.bytes));
        // Reported through the run that needs it, not as an unhandled rejection.
        assets.get(data.id)!.catch(() => undefined);
        return;

      case 'engine': {
        const engine = { ...data, url: scriptUrl(data.source) };
        engines.set(data.id, engine);
        if (engine.builds) assets.set(engine.builds, build(engine));
        if (engine.standby !== 'none') prepare(engine);
        return;
      }

      case 'start': {
        const engine = engines.get(data.engine);
        if (!engine) return send({ type: 'crashed', run: data.run, message: `Unknown engine ${data.engine}.` });
        const { worker, supplied } = waiting.get(engine.id) ?? spawn(engine);
        waiting.delete(engine.id);
        running.set(data.run, { worker, engine });

        const program = new MessageChannel();
        const { config, outputLimit } = data;
        relay.postMessage({ type: 'link', outputLimit } satisfies RelayLink, [program.port1, ports[0]!]);
        // An engine may still be compiling. Its files have to arrive first.
        void supplied.then(() => {
          worker.postMessage({ type: 'start', config, outputLimit } satisfies WorkerCommand, [program.port2]);
        });
        if (engine.standby === 'eager') prepare(engine);
        return;
      }

      case 'kill': {
        const entry = running.get(data.run);
        entry?.worker.terminate();
        running.delete(data.run);
        send({ type: 'killed', run: data.run });
        if (entry?.engine.standby === 'after-run') prepare(entry.engine);
        return;
      }

      case 'ping':
        return send({ type: 'pong', id: data.id });
    }
  };
  send({ type: 'ready' });
}

function scriptUrl(source: string): string {
  return URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

if (self.origin === 'null') {
  const connect = (event: MessageEvent): void => {
    const port = event.ports[0];
    if (event.source !== window.parent || !port || !isConnectMessage(event.data)) return;
    window.removeEventListener('message', connect);
    start(port);
  };
  window.addEventListener('message', connect);
} else {
  // Opened directly or embedded without a sandbox. Running programs here would
  // give them the origin that holds the user's projects.
  document.body.textContent = 'This page only works inside DuckCode’s sandbox.';
}
