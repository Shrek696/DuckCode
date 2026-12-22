import pageScript from './page/main.ts?sandbox';
import { isConnectMessage } from '../protocol';
import { HELLO, type HostCommand, type HostEvent, type PageBoot } from './protocol';
import { MessageLimiter } from './limiter';

/**
 * The script of preview.html.
 *
 * It holds one frame with the user's page and stands between that page and the
 * app. The page can't reach this script: both are sandboxed, and each frame has
 * an opaque origin of its own. What the page sends is only counted here; the
 * app checks what it says.
 */

/** Never more than this page has itself, see src/preview/frame.ts. */
const SANDBOX_FLAGS = 'allow-scripts allow-forms allow-modals';
const PAGE = `<!doctype html><script>${pageScript.replace(/<\/(script)/gi, '<\\/$1')}</script>`;

interface Shown {
  load: number;
  boot: PageBoot;
  frame: HTMLIFrameElement;
  port: MessagePort | null;
}

function start(port: MessagePort): void {
  const base = document.createElement('base');
  document.head.append(base);
  let shown: Shown | null = null;

  const send = (event: HostEvent): void => port.postMessage(event);
  const limiter = new MessageLimiter((messages) => {
    if (shown) send({ type: 'page', load: shown.load, messages });
  });

  function show(load: number, boot: PageBoot): void {
    shown?.port?.close();
    shown?.frame.remove();
    limiter.reset();
    // The page inherits this address as the one its own addresses are relative to.
    base.href = boot.url;
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', SANDBOX_FLAGS);
    frame.title = 'Page';
    frame.srcdoc = PAGE;
    shown = { load, boot, frame, port: null };
    document.body.append(frame);
  }

  window.addEventListener('message', ({ source, data }) => {
    if (!shown || source !== shown.frame.contentWindow || data !== HELLO) return;
    if (shown.port) {
      // The frame started over, because the page reloaded itself.
      limiter.add([{ type: 'navigate', url: shown.boot.url, mode: 'reload' }]);
      return;
    }
    const channel = new MessageChannel();
    shown.port = channel.port1;
    shown.port.onmessage = ({ data: message }: MessageEvent<unknown>) => {
      if (typeof message === 'number') send({ type: 'pong', id: message });
      else if (Array.isArray(message)) limiter.add(message);
    };
    shown.frame.contentWindow!.postMessage(shown.boot, '*', [channel.port2]);
  });

  port.onmessage = ({ data }: MessageEvent<HostCommand>) => {
    if (data.type === 'load') show(data.load, data.boot);
    else if (shown?.port) shown.port.postMessage(data.id);
    else send({ type: 'pong', id: data.id });
  };
  send({ type: 'ready' });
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
  // Opened directly or embedded without a sandbox. A page shown here would run
  // in the origin that holds the user's projects.
  document.body.textContent = 'This page only works inside DuckCode’s sandbox.';
}
