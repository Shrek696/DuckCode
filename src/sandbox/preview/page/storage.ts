import type { PageState } from '../protocol';
import { defineAccessor } from './natives';

type Changed = (key: string, value: string | null) => void;

/** As much as browsers allow. */
const MAX_CHARS = 5_000_000;

/**
 * `localStorage` in memory. A sandboxed page has no storage of its own, and
 * browsers throw as soon as a script mentions it. What is stored here lives as
 * long as the preview, survives reloads and never touches the real storage.
 */
export function createStorage(entries: [string, string][], changed: Changed): Storage {
  const items = new Map(entries);
  let size = entries.reduce((sum, [key, value]) => sum + key.length + value.length, 0);

  const write = (key: string, value: string): void => {
    const old = items.get(key);
    const next = size + value.length - (old === undefined ? -key.length : old.length);
    if (next > MAX_CHARS) {
      throw new DOMException(`Setting the value of '${key.slice(0, 100)}' exceeded the quota.`, 'QuotaExceededError');
    }
    size = next;
    items.set(key, value);
    if (old !== value) changed(key, value);
  };
  const erase = (key: string): void => {
    const old = items.get(key);
    if (old === undefined) return;
    size -= key.length + old.length;
    items.delete(key);
    changed(key, null);
  };

  const methods = {
    getItem: (key: string) => items.get(String(key)) ?? null,
    setItem: (key: string, value: string) => write(String(key), String(value)),
    removeItem: (key: string) => erase(String(key)),
    clear: () => [...items.keys()].forEach(erase),
    key: (index: number) => [...items.keys()][index] ?? null,
  };
  return new Proxy(Object.create(Storage.prototype) as Storage, {
    get(target, key) {
      if (key === 'length') return items.size;
      if (typeof key === 'string') {
        if (Object.hasOwn(methods, key)) return methods[key as keyof typeof methods];
        const item = items.get(key);
        if (item !== undefined) return item;
      }
      // Methods a page has added to Storage.prototype.
      return Object.getOwnPropertyDescriptor(Storage.prototype, key)?.value ?? Reflect.get(Object.prototype, key, target);
    },
    set(_, key, value) {
      if (typeof key === 'string') write(key, String(value));
      return true;
    },
    has: (_, key) => (typeof key === 'string' && items.has(key)) || key in Storage.prototype,
    deleteProperty(_, key) {
      if (typeof key === 'string') erase(key);
      return true;
    },
    ownKeys: () => [...items.keys()],
    getOwnPropertyDescriptor(_, key) {
      const value = typeof key === 'string' ? items.get(key) : undefined;
      return value === undefined ? undefined : { value, writable: true, enumerable: true, configurable: true };
    },
    defineProperty(_, key, { value }) {
      if (typeof key === 'string') write(key, String(value));
      return true;
    },
  });
}

interface Cookie {
  value: string;
  /** Milliseconds since 1970, or null for as long as the preview is open. */
  expires: number | null;
}

/** `document.cookie`, which throws in a sandbox as well. Kept in memory like the storage. */
export function createCookies(entries: [string, string][], changed: Changed): { get(): string; set(text: string): void } {
  const cookies = new Map<string, Cookie>(
    entries.map(([name, text]) => {
      const [expires = '', ...value] = text.split('|');
      return [name, { value: value.join('|'), expires: expires === '' ? null : Number(expires) }];
    }),
  );
  const isOver = ({ expires }: Cookie): boolean => expires !== null && expires <= Date.now();
  return {
    get: () =>
      [...cookies]
        .filter(([, cookie]) => !isOver(cookie))
        .map(([name, { value }]) => (name === '' ? value : `${name}=${value}`))
        .join('; '),
    set(text) {
      const [pair = '', ...attributes] = String(text).slice(0, 4096).split(';');
      const [, name = '', value = ''] = /^\s*(?:([^=]*?)\s*=)?\s*(.*?)\s*$/s.exec(pair) ?? [];
      const cookie: Cookie = { value, expires: null };
      for (const attribute of attributes) {
        const [key = '', setting = ''] = attribute.split(/=(.*)/s).map((part) => part.trim());
        if (/^max-age$/i.test(key) && /^-?\d+$/.test(setting)) cookie.expires = Date.now() + Number(setting) * 1000;
        else if (/^expires$/i.test(key) && cookie.expires === null) cookie.expires = Date.parse(setting) || null;
      }
      if (isOver(cookie)) {
        if (cookies.delete(name)) changed(name, null);
      } else {
        cookies.set(name, cookie);
        changed(name, `${cookie.expires ?? ''}|${value}`);
      }
    },
  };
}

export function installStorage(state: PageState, changed: (area: 'local' | 'session' | 'cookies', key: string, value: string | null) => void): void {
  const local = createStorage(state.local, (key, value) => changed('local', key, value));
  const session = createStorage(state.session, (key, value) => changed('session', key, value));
  const cookies = createCookies(state.cookies, (key, value) => changed('cookies', key, value));
  defineAccessor(window, 'localStorage', () => local);
  defineAccessor(window, 'sessionStorage', () => session);
  defineAccessor(Document.prototype, 'cookie', () => cookies.get(), (text: string) => cookies.set(text));
}
