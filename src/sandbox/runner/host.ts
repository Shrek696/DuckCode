import relaySource from './relay.ts?sandbox';
import {
  isConnectMessage,
  type BootFailure,
  type EngineAsset,
  type HostCommand,
  type HostEvent,
  type RelayLink,
  type StandbyPolicy,
  type WorkerCommand,
} from '../protocol';

/**
 * The script of runner.html, the page that runs programs.
 *
 * It lives in an opaque origin without network access and never evaluates
 * anything itself: programs only ever run in the workers it starts, one fresh
 * worker per run. That keeps this page responsive, so it can always terminate
 * them.
 */

interface Engine {
  id: string;
  url: string;
  assets: string[];
  standby: StandbyPolicy;
}

function start(port: MessagePort): void {
  const assets = new Map<string, Promise<EngineAsset>>();
  const engines = new Map<string, Engine>();
  const waiting = new Map<string, Worker>();
  const running = new Map<number, { worker: Worker; engine: Engine }>();
  const relay = new Worker(scriptUrl(relaySource));

  const send = (event: HostEvent): void => port.postMessage(event);

  function spawn(engine: Engine): Worker {
    const worker = new Worker(engine.url);
    const wanted = engine.assets.map((id) => assets.get(id) ?? Promise.reject(new Error(`${id} is missing.`)));
    Promise.all(wanted).then(
      (loaded) => {
        const boot = Object.fromEntries(engine.assets.map((id, index) => [id, loaded[index]!]));
        worker.postMessage({ type: 'boot', assets: boot } satisfies WorkerCommand);
      },
      (error: unknown) => fail(worker, messageOf(error)),
    );
    worker.onmessage = ({ data }: MessageEvent<Partial<BootFailure> | null>) => {
      // Programs talk through their own port. Anything else arriving here is
      // either a failed start or a program going around the kernel.
      const reason = data?.type === 'boot-failed' ? String(data.message) : 'The program broke out of its channel.';
      fail(worker, reason);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      fail(worker, event.message || 'The engine could not start.');
    };
    return worker;
  }

  function fail(worker: Worker, message: string): void {
    worker.terminate();
    for (const [id, candidate] of waiting) if (candidate === worker) waiting.delete(id);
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
        if (engine.standby !== 'none') prepare(engine);
        return;
      }

      case 'start': {
        const engine = engines.get(data.engine);
        if (!engine) return send({ type: 'crashed', run: data.run, message: `Unknown engine ${data.engine}.` });
        const worker = waiting.get(engine.id) ?? spawn(engine);
        waiting.delete(engine.id);
        running.set(data.run, { worker, engine });

        const program = new MessageChannel();
        const { config, outputLimit } = data;
        relay.postMessage({ type: 'link', outputLimit } satisfies RelayLink, [program.port1, ports[0]!]);
        worker.postMessage({ type: 'start', config, outputLimit } satisfies WorkerCommand, [program.port2]);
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
