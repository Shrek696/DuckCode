import { parseUrl, SITE_ORIGIN } from './site';

/** An import map with every address made absolute, longest keys first. */
export interface ImportMap {
  imports: [key: string, target: string | null][];
  scopes: [prefix: string, imports: [key: string, target: string | null][]][];
}

export const EMPTY_IMPORT_MAP: ImportMap = { imports: [], scopes: [] };

/** Reads the text of `<script type="importmap">`. Throws what `JSON.parse` throws. */
export function parseImportMap(text: string, baseUrl: string): ImportMap {
  const json = JSON.parse(text) as { imports?: unknown; scopes?: unknown };
  const readImports = (value: unknown): [string, string | null][] =>
    Object.entries(isRecord(value) ? value : {})
      .filter(([key]) => key !== '')
      .map(([key, target]): [string, string | null] => [
        looksLikeUrl(key) ? (parseUrl(key, baseUrl)?.href ?? key) : key,
        typeof target === 'string' && looksLikeUrl(target) ? (parseUrl(target, baseUrl)?.href ?? null) : null,
      ])
      .sort(([a], [b]) => (a < b ? 1 : -1));
  return {
    imports: readImports(json.imports),
    scopes: Object.entries(isRecord(json.scopes) ? json.scopes : {})
      .map(([prefix, imports]): ImportMap['scopes'][number] => [parseUrl(prefix, baseUrl)?.href ?? prefix, readImports(imports)])
      .sort(([a], [b]) => (a < b ? 1 : -1)),
  };
}

/**
 * Follows the import map. Returns an absolute address, or the specifier itself
 * when it is a bare name that the map doesn't know.
 */
export function resolveSpecifier(specifier: string, importer: string, map: ImportMap): string {
  const url = looksLikeUrl(specifier) ? parseUrl(specifier, importer)?.href : undefined;
  const wanted = url ?? specifier;
  for (const [prefix, imports] of map.scopes) {
    if (importer === prefix || (prefix.endsWith('/') && importer.startsWith(prefix))) {
      const target = lookUp(wanted, imports);
      if (target) return target;
    }
  }
  return lookUp(wanted, map.imports) ?? wanted;
}

function lookUp(wanted: string, imports: [string, string | null][]): string | null {
  for (const [key, target] of imports) {
    if (target === null) continue;
    if (key === wanted) return target;
    if (key.endsWith('/') && wanted.startsWith(key)) return parseUrl(wanted.slice(key.length), target)?.href ?? null;
  }
  return null;
}

/** Anything that isn't a bare package name. */
function looksLikeUrl(specifier: string): boolean {
  return /^(?:\.{0,2}\/|[a-z][a-z\d+.-]*:)/i.test(specifier);
}

export function isInSite(address: string): boolean {
  return address === SITE_ORIGIN || address.startsWith(`${SITE_ORIGIN}/`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
