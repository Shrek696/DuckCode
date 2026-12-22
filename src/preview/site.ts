/**
 * The address the page believes it has.
 *
 * Pages need a web address: links resolve against it, `import.meta.url` and
 * `location` show it. Nobody can own a name below ".invalid" (RFC 2606), so a
 * request that slips past DuckCode leads nowhere, with or without network access.
 */
export const SITE_ORIGIN = 'https://preview.invalid';

/** The name under which prepared scripts find the runtime of the page they are in. */
export const RUNTIME = '__duckcode__';

/** "/css/my style.css" → "https://preview.invalid/css/my%20style.css" */
export function urlOf(path: string): string {
  try {
    return SITE_ORIGIN + encodeURI(path).replace(/[?#]/g, encodeURIComponent);
  } catch {
    // Half a surrogate pair in a file name. No address leads there.
    return `${SITE_ORIGIN}/`;
  }
}

/** The project path an address stands for, or null when it leads somewhere else. */
export function pathOf(address: string, base?: string): string | null {
  const url = parseUrl(address, base);
  if (url?.origin !== SITE_ORIGIN) return null;
  try {
    return decodeURIComponent(url.pathname);
  } catch {
    return url.pathname;
  }
}

export function parseUrl(address: string, base?: string): URL | null {
  try {
    return new URL(address, base);
  } catch {
    return null;
  }
}

/** What a web server sends for this path: the file itself, or a folder's index page. */
export function findPage(path: string, has: (path: string) => boolean): string | null {
  const plain = path.length > 1 ? path.replace(/\/+$/, '') : path;
  const folder = plain === '/' ? '' : plain;
  const candidates = [path, `${folder}/index.html`, `${folder}/index.htm`, `${folder}.html`];
  return candidates.find((candidate) => candidate !== '' && candidate !== '/' && has(candidate)) ?? null;
}
