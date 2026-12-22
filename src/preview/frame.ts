import type { HostCommand, PageBoot } from '../sandbox/preview/protocol';
import { PROTOCOL_VERSION, type ConnectMessage } from '../sandbox/protocol';
import { parseHostEvent } from './messages';

/** The app's end of preview.html. */

const LOAD_TIMEOUT_MS = 20_000;
const HEARTBEAT_MS = 1_000;
/** A page that hasn't answered for this long is stuck. */
const SILENCE_MS = 3_500;

/**
 * What the sandbox lets a page do besides running scripts.
 *
 *  - No `allow-same-origin`: the page gets an opaque origin, so the app's
 *    storage, cookies and DOM are out of reach.
 *  - `allow-forms`: without it, browsers don't even fire `submit`, which most
 *    pages with a form rely on. Nothing can be sent anywhere, because the
 *    policy of the page says `form-action 'none'`.
 *  - `allow-modals`: `alert`, `confirm` and `prompt` stop the script until they
 *    are answered, so they can't be imitated. The browser says that an embedded
 *    page is asking, and offers to silence one that doesn't stop.
 *  - No popups, no navigation of the app, no downloads, no pointer lock.
 *
 * A frame inside another one never gets more than the outer frame has. That is
 * why the host page carries the same flags as the page it shows.
 */
export const SANDBOX_FLAGS = 'allow-scripts allow-forms allow-modals';

export interface FrameListener {
  page(load: number, messages: unknown[]): void;
  /** The page stopped answering, or answers again. */
  silence(silent: boolean): void;
}

export class PreviewFrame {
  readonly network: boolean;
  readonly #iframe: HTMLIFrameElement;
  readonly #listener: FrameListener;
  #port: MessagePort | null = null;
  #heartbeat: ReturnType<typeof setInterval> | undefined;
  #fail: ((error: Error) => void) | null = null;
  #pinged = 0;
  #answered = 0;
  #waitingSince = 0;
  #silent = false;

  private constructor(container: HTMLElement, network: boolean, listener: FrameListener) {
    this.network = network;
    this.#listener = listener;
    // The container may be in a window of its own.
    const iframe = container.ownerDocument.createElement('iframe');
    iframe.setAttribute('sandbox', SANDBOX_FLAGS);
    iframe.title = 'Preview';
    iframe.style.cssText = 'display:block;width:100%;height:100%;border:0;background:#fff;color-scheme:light';
    const page = network ? 'preview-net' : 'preview';
    iframe.src = new URL(`${import.meta.env.BASE_URL}sandbox/${page}.html`, document.baseURI).href;
    this.#iframe = iframe;
  }

  static async open(container: HTMLElement, network: boolean, listener: FrameListener): Promise<PreviewFrame> {
    const frame = new PreviewFrame(container, network, listener);
    try {
      await frame.#connect(container);
    } catch (error) {
      frame.close();
      throw error;
    }
    return frame;
  }

  /** False once the frame has been taken out of the page, which ends everything in it. */
  get attached(): boolean {
    return this.#iframe.isConnected;
  }

  load(load: number, boot: PageBoot): void {
    this.#send({ type: 'load', load, boot });
  }

  close(): void {
    clearInterval(this.#heartbeat);
    this.#port?.close();
    this.#iframe.remove();
    this.#fail?.(new Error('The preview was closed.'));
  }

  async #connect(container: HTMLElement): Promise<void> {
    const iframe = this.#iframe;
    const { port1, port2 } = new MessageChannel();
    this.#port = port1;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('The preview did not load. Check your connection and try again.'));
      }, LOAD_TIMEOUT_MS);
      this.#fail = (error) => {
        clearTimeout(timer);
        reject(error);
      };
      port1.onmessage = ({ data }: MessageEvent<unknown>) => {
        const event = parseHostEvent(data);
        if (event?.type === 'ready') {
          clearTimeout(timer);
          resolve();
        } else if (event?.type === 'pong') {
          this.#answered = event.id;
        } else if (event) {
          this.#listener.page(event.load, event.messages);
        }
      };
      iframe.onload = () => {
        const hello: ConnectMessage = { duckcode: 'connect', version: PROTOCOL_VERSION };
        // An opaque origin can't be named as the target. What is loaded there is
        // the page above: the app's policy keeps this frame on the app's site.
        iframe.contentWindow?.postMessage(hello, '*', [port2]);
        iframe.onload = null;
      };
      container.append(iframe);
    });
    this.#fail = null;
    this.#heartbeat = setInterval(() => this.#beat(), HEARTBEAT_MS);
  }

  #beat(): void {
    // Browsers slow pages down that nobody can see. That is no reason to worry.
    if (!this.attached || this.#iframe.ownerDocument.hidden) {
      this.#pinged = this.#answered;
      return;
    }
    const now = performance.now();
    if (this.#answered === this.#pinged) {
      this.#waitingSince = now;
      this.#send({ type: 'ping', id: ++this.#pinged });
      this.#setSilent(false);
    } else if (now - this.#waitingSince > SILENCE_MS) {
      this.#setSilent(true);
    }
  }

  #setSilent(silent: boolean): void {
    if (silent === this.#silent) return;
    this.#silent = silent;
    this.#listener.silence(silent);
  }

  #send(command: HostCommand): void {
    this.#port!.postMessage(command);
  }
}
