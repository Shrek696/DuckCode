import type {
  ConnectMessage,
  HostCommand,
  HostEvent,
  ProgramCommand,
  ProgramMessage,
  StandbyPolicy,
} from './protocol';
import { PROTOCOL_VERSION } from './protocol';
import { parseHostEvent, parseProgramMessage } from './validate';

/** The app's end of runner.html: starts programs in it and gets rid of them. */

const LOAD_TIMEOUT_MS = 20_000;
const ANSWER_TIMEOUT_MS = 8_000;
const HEARTBEAT_MS = 2_000;
/** Unanswered heartbeats before the page counts as gone. */
const MISSED_HEARTBEATS = 4;
const KILL_TIMEOUT_MS = 1_500;

export interface ProgramListener {
  message(message: ProgramMessage): void;
  /** The worker or the whole page died. Nothing follows after this. */
  crash(message: string): void;
}

export interface RunningProgram {
  send(command: ProgramCommand, transfer?: Transferable[]): void;
  /** Terminates the worker. Resolves when it is certain that it is gone. */
  kill(): Promise<void>;
}

export class RunnerFrame {
  readonly #iframe: HTMLIFrameElement;
  readonly #port: MessagePort;
  readonly #assets = new Set<string>();
  readonly #engines = new Set<string>();
  readonly #programs = new Map<number, { port: MessagePort; listener: ProgramListener }>();
  readonly #kills = new Map<number, () => void>();
  #nextRun = 1;
  #alive = true;
  #heartbeat: ReturnType<typeof setInterval> | undefined;
  #missed = 0;

  private constructor(iframe: HTMLIFrameElement, port: MessagePort) {
    this.#iframe = iframe;
    this.#port = port;
  }

  static async open(network: boolean): Promise<RunnerFrame> {
    const page = network ? 'runner-net' : 'runner';
    const { iframe, port } = await openSandbox(page, document.body);
    iframe.title = 'Program runner';
    iframe.setAttribute('aria-hidden', 'true');
    iframe.tabIndex = -1;
    const frame = new RunnerFrame(iframe, port);
    await frame.#ready();
    return frame;
  }

  get alive(): boolean {
    return this.#alive;
  }

  hasAsset(id: string): boolean {
    return this.#assets.has(id);
  }

  /** Moves the bytes into the sandbox. They are gone from this side afterwards. */
  addAsset(id: string, bytes: ArrayBuffer, compile: boolean): void {
    this.#assets.add(id);
    this.#send({ type: 'asset', id, bytes, compile }, [bytes]);
  }

  hasEngine(id: string): boolean {
    return this.#engines.has(id);
  }

  addEngine(id: string, source: string, assets: string[], standby: StandbyPolicy): void {
    this.#engines.add(id);
    this.#send({ type: 'engine', id, source, assets, standby });
  }

  start(engine: string, config: unknown, outputLimit: number, listener: ProgramListener): RunningProgram {
    const run = this.#nextRun++;
    const { port1: port, port2 } = new MessageChannel();
    port.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (!Array.isArray(data)) return;
      for (const raw of data) {
        // The listener may end the run while a batch is being handled.
        if (!this.#programs.has(run)) return;
        const message = parseProgramMessage(raw);
        if (message) listener.message(message);
      }
    };
    this.#programs.set(run, { port, listener });
    this.#send({ type: 'start', run, engine, config, outputLimit }, [port2]);
    this.#watch();
    return {
      send: (command, transfer = []) => port.postMessage(command, transfer),
      kill: () => this.#kill(run),
    };
  }

  /** Removes the page, which ends everything in it. */
  dispose(reason = 'The sandbox was closed.'): void {
    if (!this.#alive) return;
    this.#alive = false;
    clearInterval(this.#heartbeat);
    this.#port.close();
    this.#iframe.remove();
    for (const settle of this.#kills.values()) settle();
    this.#kills.clear();
    const programs = [...this.#programs.values()];
    this.#programs.clear();
    for (const { port, listener } of programs) {
      port.close();
      listener.crash(reason);
    }
  }

  #ready(): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.dispose();
        reject(new Error('The sandbox did not answer. Reload the page and try again.'));
      }, ANSWER_TIMEOUT_MS);
      this.#port.onmessage = ({ data }: MessageEvent<unknown>) => {
        const event = parseHostEvent(data);
        if (event?.type === 'ready') {
          clearTimeout(timer);
          resolve();
        } else if (event) {
          this.#handle(event);
        }
      };
      // Fires when the page's process is gone, where the browser supports it.
      this.#port.addEventListener('close', () => this.dispose(GONE));
    });
  }

  #handle(event: HostEvent): void {
    switch (event.type) {
      case 'pong':
        this.#missed = 0;
        return;
      case 'killed':
        this.#kills.get(event.run)?.();
        this.#kills.delete(event.run);
        return;
      case 'crashed': {
        const program = this.#programs.get(event.run);
        this.#programs.delete(event.run);
        program?.port.close();
        program?.listener.crash(event.message);
      }
    }
  }

  #kill(run: number): Promise<void> {
    const program = this.#programs.get(run);
    this.#programs.delete(run);
    program?.port.close();
    if (!this.#alive) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        // The page itself is stuck, so the page has to go.
        this.dispose('The sandbox stopped answering and was restarted.');
        resolve();
      }, KILL_TIMEOUT_MS);
      this.#kills.set(run, () => {
        clearTimeout(timer);
        resolve();
      });
      this.#send({ type: 'kill', run });
    });
  }

  /** While something runs, make sure the page is still there. */
  #watch(): void {
    if (this.#heartbeat !== undefined) return;
    this.#missed = 0;
    this.#heartbeat = setInterval(() => {
      if (this.#programs.size === 0) {
        clearInterval(this.#heartbeat);
        this.#heartbeat = undefined;
      } else if (this.#missed++ >= MISSED_HEARTBEATS) {
        this.dispose(GONE);
      } else {
        this.#send({ type: 'ping', id: this.#missed });
      }
    }, HEARTBEAT_MS);
  }

  #send(command: HostCommand, transfer: Transferable[] = []): void {
    this.#port.postMessage(command, transfer);
  }
}

const GONE = 'The sandbox crashed, most likely because the program used too much memory.';

/** Loads a sandbox page and hands it a private channel. */
export async function openSandbox(
  page: string,
  container: HTMLElement,
): Promise<{ iframe: HTMLIFrameElement; port: MessagePort }> {
  const iframe = document.createElement('iframe');
  // Without allow-same-origin the page gets an opaque origin of its own.
  iframe.setAttribute('sandbox', 'allow-scripts');
  iframe.src = new URL(`${import.meta.env.BASE_URL}sandbox/${page}.html`, document.baseURI).href;
  // In view, though invisible: browsers give frames outside the view low priority.
  if (container === document.body) {
    iframe.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none';
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      iframe.remove();
      reject(new Error('The sandbox page did not load. Check your connection and try again.'));
    }, LOAD_TIMEOUT_MS);
    iframe.onload = () => {
      clearTimeout(timer);
      resolve();
    };
    container.append(iframe);
  });
  const { port1, port2 } = new MessageChannel();
  const hello: ConnectMessage = { duckcode: 'connect', version: PROTOCOL_VERSION };
  // The target has no origin that could be named here. It is the page loaded
  // above: the app's policy keeps this frame from going anywhere else.
  iframe.contentWindow!.postMessage(hello, '*', [port2]);
  return { iframe, port: port1 };
}
