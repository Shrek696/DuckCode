import { findPage, parseUrl, pathOf, SITE_ORIGIN } from '../../../preview/site';
import { define, natives } from './natives';
import type { Resources } from './resources';

export interface RequestOptions {
  resources: Resources;
  page: string;
  network: boolean;
  missing(path: string): void;
  blocked(url: string, directive: string): void;
}

/** Lets scripts load project files the way they would from a web server. */
export function installRequests({ resources, page, network, missing, blocked }: RequestOptions): void {
  const inSite = (address: string): string | null => {
    const url = parseUrl(address, document.baseURI);
    return url?.origin === SITE_ORIGIN ? pathOf(url.href) : null;
  };
  /** What a plain web server answers. It hands out files and knows nothing else. */
  const answer = (path: string, method: string): { status: 200 | 404 | 405; file: string | null } => {
    const file = findPage(path, (candidate) => resources.has(candidate));
    if (file === null) {
      missing(path);
      return { status: 404, file };
    }
    return { status: method === 'GET' || method === 'HEAD' ? 200 : 405, file };
  };
  const reasons = { 200: 'OK', 404: 'Not Found', 405: 'Method Not Allowed' };

  define(window, 'fetch', async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const address = input instanceof Request ? input.url : String(input);
    const path = inSite(address);
    if (path === null) {
      const url = parseUrl(address, document.baseURI);
      if (!network && url && /^https?:$/.test(url.protocol)) {
        blocked(url.href, 'connect-src');
        throw new TypeError(`Can’t reach ${url.href}: network access is off for this project. You can turn it on in the project’s settings.`);
      }
      return natives.fetch(input, init);
    }
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const signal = init?.signal ?? (input instanceof Request ? input.signal : null);
    signal?.throwIfAborted();
    const { status, file } = answer(path, method);
    const body = status === 200 ? resources.blob(file!)! : new Blob([reasons[status]], { type: 'text/plain;charset=utf-8' });
    const response = new Response(method === 'HEAD' ? null : body, {
      status,
      statusText: reasons[status],
      headers: { 'Content-Type': body.type, 'Content-Length': String(body.size) },
    });
    define(response, 'url', new URL(address, document.baseURI).href);
    return response;
  });

  const { open } = XMLHttpRequest.prototype;
  const nativeStatus = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'status')!;
  define(XMLHttpRequest.prototype, 'open', function (this: XMLHttpRequest, method: string, address: string, async = true, ...login: string[]) {
    for (const name of ['status', 'statusText', 'responseURL']) Reflect.deleteProperty(this, name);
    const path = inSite(String(address));
    if (path === null) {
      const url = parseUrl(String(address), document.baseURI);
      if (!network && url && /^https?:$/.test(url.protocol)) blocked(url.href, 'connect-src');
      Reflect.apply(open, this, [method, address, async, ...login]);
      return;
    }
    const verb = String(method).toUpperCase();
    const { status, file } = answer(path, verb);
    const source = status === 200 && verb === 'GET' ? resources.rawAddress(file!) : resources.script(reasons[status], '');
    Reflect.apply(open, this, ['GET', source, async]);
    // The browser only knows blob: addresses that exist, and always answers 200.
    const request = this as unknown as XMLHttpRequest;
    const reached = (): boolean => nativeStatus.get!.call(request) !== 0;
    const show = (name: string, value: unknown, before: unknown): void =>
      void natives.defineProperty(request, name, { configurable: true, get: () => (reached() ? value : before) });
    show('status', status, 0);
    show('statusText', reasons[status], '');
    show('responseURL', new URL(String(address), document.baseURI).href, '');
  });

  const NativeAudio = window.Audio;
  define(window, 'Audio', function Audio(address?: string) {
    const audio = new NativeAudio();
    if (address !== undefined) audio.src = address;
    return audio;
  });
  window.Audio.prototype = NativeAudio.prototype;

  if (typeof FontFace === 'function') {
    const NativeFontFace = FontFace;
    define(window, 'FontFace', class extends NativeFontFace {
      constructor(family: string, source: string | BufferSource, descriptors?: FontFaceDescriptors) {
        super(family, typeof source === 'string' ? resources.css(source, document.baseURI, page) : source, descriptors);
      }
    });
  }

  const sheets = CSSStyleSheet.prototype;
  const { insertRule, replace, replaceSync } = sheets;
  const filled = (css: unknown): string => resources.css(String(css), document.baseURI, page);
  define(sheets, 'insertRule', function (this: CSSStyleSheet, rule: string, index?: number) {
    return insertRule.call(this, filled(rule), index);
  });
  define(sheets, 'replace', function (this: CSSStyleSheet, css: string) {
    return replace.call(this, filled(css));
  });
  define(sheets, 'replaceSync', function (this: CSSStyleSheet, css: string) {
    replaceSync.call(this, filled(css));
  });

  if (!network) removeOpenChannels();
  // Without an origin there are no service workers, and in some browsers merely
  // asking throws. Pages are used to browsers that don't have them.
  Reflect.deleteProperty(Navigator.prototype, 'serviceWorker');
}

/**
 * The policy doesn't cover WebRTC. Taking its constructors away stops ordinary
 * code; docs/SECURITY.md says what it doesn't stop.
 */
function removeOpenChannels(): void {
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'WebTransport']) {
    Reflect.deleteProperty(window, name);
  }
}
