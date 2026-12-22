import { rewriteCss } from '../../../preview/css';
import { parseUrl, pathOf, SITE_ORIGIN, urlOf } from '../../../preview/site';
import { findFile, normalize } from '../../../runtime/bundler/resolve';
import { extname } from '../../../vfs/paths';
import type { PageBoot } from '../protocol';
import { natives } from './natives';

export type Use = 'script' | 'module' | 'other';

/**
 * Gives project files addresses the browser can load.
 *
 * There is no server and, in an opaque origin, no service worker either. What
 * works in every browser are blob: addresses, but only for the page that made
 * them: that is why this happens here and not in the app.
 */
export class Resources {
  readonly #boot: PageBoot;
  /** By use and path. */
  readonly #addresses = new Map<string, string>();
  /** The other way round: what a blob: address stands for. */
  readonly #names = new Map<string, string>();
  /** Files that are wanted but don't exist, and who wants them. */
  readonly #wanted = new Map<string, string>();
  readonly #building = new Set<string>();

  constructor(boot: PageBoot) {
    this.#boot = boot;
  }

  has(path: string): boolean {
    return this.#boot.files.has(path);
  }

  blob(path: string): Blob | undefined {
    return this.#boot.files.get(path);
  }

  /** The project's address for a blob: address, without what follows a "#". */
  nameOf(address: string): string | null {
    return this.#names.get(address.replace(/#.*$/s, '')) ?? null;
  }

  wantedBy(path: string): string | undefined {
    return this.#wanted.get(path);
  }

  /**
   * The loadable form of an address in the page, or null when it should stay as
   * it is: because it leads elsewhere, or to a file that doesn't exist. The
   * browser then asks for it in vain, which is how missing files are noticed.
   */
  resolve(raw: string, base: string, from: string, use: Use = 'other'): string | null {
    const trimmed = raw.trim();
    if (trimmed === '' || trimmed.startsWith('#')) return null;
    const url = parseUrl(trimmed, base);
    if (url?.origin !== SITE_ORIGIN) return null;
    const path = pathOf(url.href)!;
    const found = this.#find(path, use);
    if (found === null) {
      if (!this.#wanted.has(path)) this.#wanted.set(path, from);
      return null;
    }
    // The original address goes along where nothing else needs the place, so
    // that `[src$=".png"]` still matches and the page can read it back.
    return this.addressOf(found, use) + (url.hash || `#${encodeURI(trimmed)}`);
  }

  #find(path: string, use: Use): string | null {
    if (this.has(path)) return path;
    return use === 'other' ? null : findFile(normalize(path), this.#boot.files);
  }

  addressOf(path: string, use: Use): string {
    const key = `${use}:${path}`;
    const known = this.#addresses.get(key);
    if (known !== undefined) return known;
    const address = this.#create(path, use);
    this.#addresses.set(key, address);
    return address;
  }

  /** The file as it is, for scripts that read it. */
  rawAddress(path: string): string {
    const key = `raw:${path}`;
    const known = this.#addresses.get(key) ?? this.#register(this.blob(path)!, urlOf(path));
    this.#addresses.set(key, known);
    return known;
  }

  #create(path: string, use: Use): string {
    const url = urlOf(path);
    const code = use === 'script' ? this.#boot.scripts.get(path) : use === 'module' ? this.#boot.modules.get(url) : undefined;
    if (code !== undefined) return this.script(code, url);
    if (extname(path) === '.css' && this.#boot.styles.has(path)) {
      // A stylesheet that imports itself in a roundabout way.
      if (this.#building.has(path)) return 'data:text/css,';
      this.#building.add(path);
      const css = this.css(this.#boot.styles.get(path)!, url, path);
      this.#building.delete(path);
      return this.#register(new Blob([css], { type: 'text/css' }), url);
    }
    return this.#register(this.blob(path)!, url);
  }

  /** Fills in the addresses of a stylesheet or of a style attribute. */
  css(text: string, base: string, from: string): string {
    return rewriteCss(text, (address) => {
      const url = parseUrl(address, base);
      if (url?.origin !== SITE_ORIGIN || address.trim().startsWith('#')) return null;
      // In a stylesheet, "url(a.svg#b)" keeps its fragment and nothing reads the
      // address back. Without a file, the full address gets it reported missing.
      return this.resolve(address, base, from)?.replace(/#.*$/s, '').concat(url.hash) ?? url.href;
    });
  }

  script(code: string, url: string): string {
    return this.#register(new Blob([code], { type: 'text/javascript' }), url);
  }

  #register(blob: Blob, url: string): string {
    const address = natives.createObjectURL(blob);
    this.#names.set(address, url);
    return address;
  }

  /** Undoes `resolve`: the address as it was written, as far as that is known. */
  original(address: string): string {
    if (!address.startsWith('blob:')) return address;
    const [plain, hint = ''] = splitAt(address, '#');
    const name = this.#names.get(plain);
    if (name === undefined) return address;
    if (hint === '') return name;
    const written = safeDecode(hint);
    const fits = pathOf(written, name) !== null && !written.startsWith('blob:');
    return fits && this.#leadsTo(written, name) ? written : `${name}#${hint}`;
  }

  #leadsTo(written: string, name: string): boolean {
    const file = pathOf(name)!;
    const wanted = (written.split(/[?#]/)[0] ?? '').split('/').at(-1)!;
    return file.endsWith(safeDecode(wanted)) || file.includes(safeDecode(wanted).replace(/\.\w+$/, ''));
  }
}

function splitAt(text: string, mark: string): [string, string?] {
  const index = text.indexOf(mark);
  return index < 0 ? [text] : [text.slice(0, index), text.slice(index + 1)];
}

function safeDecode(text: string): string {
  try {
    return decodeURI(text);
  } catch {
    return text;
  }
}
