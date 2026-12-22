import type { PageMessage, PageState } from '../sandbox/preview/protocol';
import { parseLocation } from '../sandbox/validate';
import type { FileSnapshot, SourceLocation, Unsubscribe } from '../shared/types';
import { SiteBuilder } from './builder';
import { PreviewFrame } from './frame';
import { PAGE_LIMITS, parsePageMessage } from './messages';
import { Positions } from './positions';
import { findPage, parseUrl, pathOf, urlOf } from './site';
import type { PreviewEvent, PreviewOptions, PreviewSession, PreviewState } from './types';

interface Page {
  snapshot: FileSnapshot;
  paths: Set<string>;
  /** With query and hash. */
  url: string;
  options: PreviewOptions;
}

interface Load {
  id: number;
  page: Page;
  positions: Positions;
  finish: () => void;
}

/** A page that has been parsed counts as shown after this, whatever it still waits for. */
const PATIENCE_MS = 3_000;
/** A page may send itself elsewhere this often in ten seconds. */
const MAX_NAVIGATIONS = 30;

export class DuckPreviewSession implements PreviewSession {
  readonly #builder = new SiteBuilder();
  readonly #listeners = new Set<(event: PreviewEvent) => void>();
  /** The page's localStorage, sessionStorage and cookies. They never touch real storage. */
  readonly #stored = { local: new Map<string, string>(), session: new Map<string, string>(), cookies: new Map<string, string>() };
  #state: PreviewState = 'idle';
  #container: HTMLElement | null = null;
  #frame: { ready: Promise<PreviewFrame>; close: () => void; network: boolean } | null = null;
  #load: Load | null = null;
  #lastLoad = 0;
  #scroll: { path: string; x: number; y: number } | null = null;
  #navigations: number[] = [];
  #patience: ReturnType<typeof setTimeout> | undefined;
  #disposed = false;

  get state(): PreviewState {
    return this.#state;
  }

  on(listener: (event: PreviewEvent) => void): Unsubscribe {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  mount(container: HTMLElement): void {
    if (this.#disposed || container === this.#container) return;
    this.#closeFrame();
    this.#container = container;
    // A frame can't move without losing its page, so the page is loaded again.
    if (this.#load) void this.#show(this.#load.page, '').catch((error: unknown) => this.#fail(error));
  }

  load(snapshot: FileSnapshot, entry: string, options: PreviewOptions): Promise<void> {
    if (this.#disposed) return Promise.resolve();
    const paths = new Set(snapshot.files.map((file) => file.path));
    const current = this.#load?.page.url;
    // Like a reload in the browser: same page, same query, same place in it.
    const url = current !== undefined && pathOf(current) === entry ? current : urlOf(entry);
    if (!paths.has(entry)) this.#emit({ type: 'missing', url: entry });
    return this.#show({ snapshot, paths, url, options: { ...options } }, '');
  }

  stop(): void {
    this.#settle();
    this.#closeFrame();
    this.#load = null;
    if (this.#state !== 'idle') this.#setState('stopped');
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#settle();
    this.#closeFrame();
    this.#load = null;
    this.#container = null;
    this.#listeners.clear();
  }

  /* ---------------------------------------------------------------- Loads --- */

  /** Resolves when the page has loaded, or when something else took its place. */
  async #show(page: Page, referrer: string): Promise<void> {
    this.#settle();
    const id = ++this.#lastLoad;
    const shown = new Promise<void>((finish) => {
      this.#load = { id, page, positions: new Positions(), finish };
    });
    const load = this.#load!;
    this.#setState('loading');

    const built = await this.#builder.build(page.snapshot, page.url, page.options, this.#pageState(page, referrer));
    // Loading goes on when the preview has a place on screen, see mount().
    if (this.#load !== load || !this.#container) return this.#load === load ? undefined : shown;
    load.positions = built.positions;
    for (const { message, location } of built.problems) {
      this.#emit({ type: 'error', message, ...(location && { location }) });
    }
    const frame = await this.#openFrame(page.options.network);
    if (this.#load !== load) return shown;
    frame.load(id, built.boot);
    return shown;
  }

  #openFrame(network: boolean): Promise<PreviewFrame> {
    if (this.#frame && this.#frame.network === network) return this.#frame.ready;
    this.#closeFrame();
    let opened: PreviewFrame | null = null;
    let closed = false;
    const ready = PreviewFrame.open(this.#container!, network, {
      page: (load, messages) => this.#receive(load, messages),
      silence: (silent) => {
        if (silent && (this.#state === 'ready' || this.#state === 'loading')) this.#setState('unresponsive');
        else if (!silent && this.#state === 'unresponsive') this.#setState('ready');
      },
    }).then((frame) => {
      opened = frame;
      if (closed) frame.close();
      return frame;
    });
    const entry = {
      ready,
      network,
      close: () => {
        closed = true;
        opened?.close();
      },
    };
    this.#frame = entry;
    ready.catch(() => {
      if (this.#frame === entry) this.#frame = null;
    });
    return ready;
  }

  #closeFrame(): void {
    this.#frame?.close();
    this.#frame = null;
  }

  /** Lets go of whoever waits for the current load. */
  #settle(): void {
    clearTimeout(this.#patience);
    this.#load?.finish();
  }

  #fail(error: unknown): void {
    this.#emit({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    this.stop();
  }

  #pageState(page: Page, referrer: string): PageState {
    const path = pathOf(page.url);
    const scroll = this.#scroll?.path === path ? { x: this.#scroll!.x, y: this.#scroll!.y } : null;
    const { local, session, cookies } = this.#stored;
    return { local: [...local], session: [...session], cookies: [...cookies], scroll, referrer };
  }

  /* ------------------------------------------------------------- Messages --- */

  #receive(id: number, messages: unknown[]): void {
    for (const raw of messages) {
      // A listener may end the page while its messages are being handled.
      const load = this.#load;
      if (load?.id !== id) return;
      const message = parsePageMessage(raw);
      if (message) this.#handle(load, message);
    }
  }

  #handle(load: Load, message: PageMessage): void {
    const { positions } = load;
    const place = (at: { url: string; line: number; column: number } | undefined): { location?: SourceLocation } => {
      const location = at ? parseLocation(positions.locate(at.url, at.line, at.column)) : null;
      return location ? { location } : {};
    };
    switch (message.type) {
      case 'console':
        this.#emit({ type: 'console', level: message.level, text: positions.replaceIn(message.text), ...place(message.at) });
        return;
      case 'error':
        this.#emit({
          type: 'error',
          message: positions.replaceIn(message.message),
          ...(message.stack !== undefined && { stack: positions.replaceIn(message.stack) }),
          ...place(message.at),
        });
        return;
      case 'missing':
        this.#emit({ type: 'missing', url: message.path, ...(message.from !== undefined && { from: message.from }) });
        return;
      case 'blocked':
      case 'clear':
        this.#emit(message);
        return;
      case 'progress':
        clearTimeout(this.#patience);
        if (message.stage === 'loaded') this.#finish(load);
        else this.#patience = setTimeout(() => this.#finish(load), PATIENCE_MS);
        return;
      case 'navigate':
        this.#navigate(load.page, message.url);
        return;
      case 'state':
        this.#remember(message.area, message.key, message.value);
        return;
      case 'scroll':
        this.#scroll = { path: pathOf(load.page.url)!, x: message.x, y: message.y };
    }
  }

  #finish(load: Load): void {
    if (this.#load !== load) return;
    load.finish();
    this.#setState('ready');
  }

  #navigate(from: Page, url: string): void {
    const here = pathOf(from.url)!;
    const path = pathOf(url);
    if (path === null) {
      this.#emit({ type: 'blocked', url, directive: 'navigation' });
      return;
    }
    const target = findPage(path, (candidate) => from.paths.has(candidate));
    if (target === null) {
      this.#emit({ type: 'missing', url: path, from: here });
      return;
    }
    const now = performance.now();
    this.#navigations = [...this.#navigations.filter((time) => now - time < 10_000), now];
    if (this.#navigations.length > MAX_NAVIGATIONS) {
      this.#emit({ type: 'error', message: 'The page keeps sending itself to another page, so it was stopped.' });
      this.stop();
      return;
    }
    const { search, hash } = parseUrl(url)!;
    this.#emit({ type: 'navigated', path: target });
    this.#show({ ...from, url: urlOf(target) + search + hash }, from.url).catch((error: unknown) => this.#fail(error));
  }

  #remember(area: 'local' | 'session' | 'cookies', key: string, value: string | null): void {
    const stored = this.#stored[area];
    if (value === null) {
      stored.delete(key);
      return;
    }
    let size = key.length + value.length;
    for (const [name, item] of stored) if (name !== key) size += name.length + item.length;
    if (size <= PAGE_LIMITS.storageChars) stored.set(key, value);
  }

  #setState(state: PreviewState): void {
    if (state === this.#state) return;
    this.#state = state;
    this.#emit({ type: 'state', state });
  }

  #emit(event: PreviewEvent): void {
    for (const listener of [...this.#listeners]) listener(event);
  }
}
