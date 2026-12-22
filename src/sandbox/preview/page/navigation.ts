import { parseUrl, SITE_ORIGIN } from '../../../preview/site';
import type { PageBoot } from '../protocol';
import type { Channel } from './channel';
import { runLast } from './errors';
import { define, defineAccessor, natives } from './natives';

interface Entry {
  url: string;
  state: unknown;
}

export interface Navigation {
  /** Stands in for `location`, which belongs to the frame and can't be replaced. */
  readonly location: Location;
  listen(): void;
}

/**
 * Gives the page an address and a history of its own.
 *
 * The frame never goes anywhere: its policy forbids that. Links, forms and
 * scripts that lead to another page of the project ask the app to show it. The
 * history is kept here as well, so that a page can't walk the tab, and with it
 * the app, back to some other site.
 */
export function createNavigation(boot: PageBoot, channel: Channel): Navigation {
  const { network } = boot.options;
  let current = new URL(boot.url);
  const entries: Entry[] = [{ url: current.href, state: null }];
  let index = 0;

  const warn = (text: string): void => channel.send({ type: 'console', level: 'warn', text });
  const resolve = (address: unknown): URL => {
    const url = parseUrl(String(address), document.baseURI);
    if (!url) throw new DOMException(`'${String(address)}' is not a valid URL.`, 'SyntaxError');
    return url;
  };
  const isSamePage = (url: URL): boolean =>
    url.origin === current.origin && url.pathname === current.pathname && url.search === current.search;

  const leave = (url: URL, mode: 'push' | 'replace' | 'reload'): void => {
    if (url.origin === SITE_ORIGIN) channel.send({ type: 'navigate', url: url.href, mode });
    else if (network && url.protocol === 'https:') natives.location.href = url.href;
    else channel.send({ type: 'blocked', url: url.href, directive: 'navigation' });
    channel.flush();
  };

  const goToFragment = (url: URL, replace: boolean): void => {
    if (url.href !== current.href) {
      if (replace) entries[index] = { url: url.href, state: null };
      else entries.splice(++index, entries.length, { url: url.href, state: null });
    }
    current = url;
    // The browser scrolls, marks the :target and fires "hashchange".
    natives.location.hash = url.hash;
  };

  const go = (address: unknown, mode: 'push' | 'replace' = 'push'): void => {
    const url = resolve(address);
    if (url.protocol === 'javascript:') natives.location.href = url.href;
    else if (isSamePage(url) && (url.hash !== '' || String(address).includes('#'))) goToFragment(url, mode === 'replace');
    else leave(url, mode);
  };

  const change = (part: 'search' | 'pathname' | 'hash') => (value: string) => {
    const url = new URL(current);
    url[part] = String(value);
    if (part === 'hash') goToFragment(url, false);
    else leave(url, 'push');
  };

  const location = Object.create(Location.prototype) as Location;
  defineAccessor(location, 'href', () => current.href, (address: string) => go(address));
  for (const part of ['origin', 'protocol', 'host', 'hostname', 'port'] as const) {
    defineAccessor(location, part, () => current[part], () => undefined);
  }
  for (const part of ['pathname', 'search', 'hash'] as const) defineAccessor(location, part, () => current[part], change(part));
  define(location, 'assign', (address: string) => go(address));
  define(location, 'replace', (address: string) => go(address, 'replace'));
  define(location, 'reload', () => leave(current, 'reload'));
  define(location, 'toString', () => current.href);
  define(location, Symbol.toPrimitive, () => current.href);

  /* -------------------------------------------------------------- History --- */

  const record = (replace: boolean) => (state: unknown, _title: unknown, address?: unknown) => {
    const url = address === undefined || address === null ? current : resolve(address);
    if (url.origin !== SITE_ORIGIN) {
      throw new DOMException(`A history entry can't have the address '${url.href}' of another site.`, 'SecurityError');
    }
    const entry = { url: url.href, state: structuredClone(state) };
    if (replace) entries[index] = entry;
    else entries.splice(++index, entries.length, entry);
    current = new URL(url);
  };
  const travel = (delta: number): void => {
    if (delta === 0) return leave(current, 'reload');
    natives.setTimeout(() => {
      const entry = entries[index + delta];
      if (!entry) return;
      index += delta;
      const before = current;
      current = new URL(entry.url);
      window.dispatchEvent(new PopStateEvent('popstate', { state: entry.state }));
      if (before.hash !== current.hash) natives.location.hash = current.hash;
    }, 0);
  };
  define(History.prototype, 'pushState', record(false));
  define(History.prototype, 'replaceState', record(true));
  define(History.prototype, 'back', () => travel(-1));
  define(History.prototype, 'forward', () => travel(1));
  define(History.prototype, 'go', (delta = 0) => travel(Math.trunc(Number(delta)) || 0));
  defineAccessor(History.prototype, 'state', () => entries[index]!.state);
  defineAccessor(History.prototype, 'length', () => entries.length);

  /* ------------------------------------------------------ Links and forms --- */

  const linkOf = (event: Event): Element | null => {
    for (const target of event.composedPath()) {
      if (target instanceof Element && /^(?:a|area)$/.test(target.localName) && addressOf(target) !== null) return target;
    }
    return null;
  };
  const addressOf = (link: Element): string | null =>
    natives.getAttribute.call(link, 'href') ?? natives.getAttribute.call(link, 'xlink:href');

  /**
   * Keeps the browser from following a link or sending a form by itself, which
   * would replace the page with an error. Aimed at a new window, which the
   * sandbox doesn't open, nothing happens even when `preventDefault` comes too late.
   */
  const disarm = (element: Element): void => {
    const target = natives.getAttribute.call(element, 'target');
    natives.setAttribute.call(element, 'target', '_blank');
    natives.setTimeout(() => {
      if (target === null) natives.removeAttribute.call(element, 'target');
      else natives.setAttribute.call(element, 'target', target);
    }, 0);
  };

  const onClick = (event: MouseEvent): void => {
    const link = linkOf(event);
    const address = link && addressOf(link);
    if (!link || address === null || /^\s*javascript:/i.test(address)) return;
    disarm(link);
    runLast('click', event, () => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      if (link.hasAttribute('download')) {
        warn('Downloads don’t work in the preview. They will on a web server.');
      } else if (parseUrl(address, document.baseURI)) {
        go(address);
      }
    });
  };

  const send = (form: HTMLFormElement, submitter: HTMLElement | null): void => {
    const setting = (name: string): string | null =>
      (submitter && natives.getAttribute.call(submitter, `form${name}`)) ?? natives.getAttribute.call(form, name);
    const url = parseUrl(setting('action')?.trim() || current.href, document.baseURI);
    if (!url) return;
    if (setting('method')?.toLowerCase() === 'post') {
      if (url.origin === SITE_ORIGIN) warn('The form was sent with POST. There is no server that could receive its data, so only the page was opened.');
    } else {
      const fields = [...new FormData(form, submitter)].map(([name, value]) => [name, typeof value === 'string' ? value : value.name]);
      url.search = new URLSearchParams(fields).toString();
    }
    url.hash = '';
    leave(url, 'push');
  };

  const onSubmit = (event: SubmitEvent): void => {
    const form = event.target as HTMLFormElement;
    const { submitter } = event;
    const method = (submitter && natives.getAttribute.call(submitter, 'formmethod')) ?? natives.getAttribute.call(form, 'method');
    if (method?.toLowerCase() === 'dialog') return;
    disarm(form);
    runLast('submit', event, () => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      send(form, submitter);
    });
  };
  define(HTMLFormElement.prototype, 'submit', function (this: HTMLFormElement) {
    send(this, null);
  });

  define(window, 'open', (address: unknown = '') => {
    const url = String(address) === '' ? null : parseUrl(String(address), document.baseURI);
    if (url?.origin === SITE_ORIGIN) go(url.href);
    else if (url) leave(url, 'push');
    else warn('The preview can’t open windows. window.open() returned null.');
    return null;
  });

  /* ------------------------------------------------------------ Documents --- */

  const pageOnly = (): string => current.href;
  defineAccessor(Document.prototype, 'URL', pageOnly);
  defineAccessor(Document.prototype, 'documentURI', pageOnly);
  defineAccessor(Document.prototype, 'referrer', () => boot.state.referrer);
  defineAccessor(Document.prototype, 'domain', () => current.hostname, () => undefined);

  const restoreScroll = (): void => {
    if (boot.state.scroll) window.scrollTo({ left: boot.state.scroll.x, top: boot.state.scroll.y, behavior: 'instant' });
    else if (current.hash !== '') natives.location.hash = current.hash;
  };

  return {
    location,
    listen() {
      natives.addEventListener('click', onClick, true);
      natives.addEventListener('submit', onSubmit, true);
      // Closing the tab is the app's business. A page can't hold it back.
      natives.addEventListener('beforeunload', (event) => event.stopImmediatePropagation(), true);

      let touched = false;
      const touch = (): void => {
        touched = true;
      };
      for (const type of ['wheel', 'pointerdown', 'keydown', 'touchstart']) {
        natives.addEventListener(type, touch, { capture: true, passive: true });
      }
      document.addEventListener('DOMContentLoaded', restoreScroll);
      // Pictures may have made room only now.
      natives.addEventListener('load', () => {
        if (!touched) restoreScroll();
      });

      let waiting = false;
      natives.addEventListener(
        'scroll',
        () => {
          if (waiting) return;
          waiting = true;
          natives.setTimeout(() => {
            waiting = false;
            channel.send({ type: 'scroll', x: window.scrollX, y: window.scrollY });
          }, 150);
        },
        { passive: true },
      );
      refreshFrom(boot.html, go);
    },
  };
}

/** `<meta http-equiv="refresh" content="3; url=next.html">` */
function refreshFrom(html: string, go: (address: string) => void): void {
  if (!/http-equiv\s*=\s*["']?refresh/i.test(html)) return;
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    if (!/http-equiv\s*=\s*["']?refresh/i.test(tag)) continue;
    const content = /content\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const [, delay, address] = /^\s*([\d.]+)\s*(?:[;,]\s*(?:url\s*=\s*)?["']?(.*?)["']?\s*)?$/is.exec(content?.[1] ?? content?.[2] ?? content?.[3] ?? '') ?? [];
    if (delay === undefined) continue;
    natives.addEventListener('load', () => {
      natives.setTimeout(() => (address ? go(address.replace(/&amp;/g, '&')) : history.go(0)), Number(delay) * 1000);
    });
    return;
  }
}
