/** Text search over a set of files. No worker, no UI, only the rules. */

export interface SearchQuery {
  text: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
  /** Comma separated patterns such as "*.py, src/**". Empty means everywhere. */
  include: string;
  exclude: string;
}

export interface SearchMatch {
  /** 1-based, counted in UTF-16 units like the editor does. */
  line: number;
  column: number;
  length: number;
  /** Offset in the file. Identifies the match when replacing. */
  offset: number;
  /** The line, shortened around the match. */
  preview: string;
  /** Where the match starts in the preview. */
  previewStart: number;
  previewLength: number;
}

export interface FileMatches {
  path: string;
  matches: SearchMatch[];
}

export const MAX_MATCHES = 5000;
const MAX_MATCHES_PER_FILE = 1000;
/** The side bar is narrow, so the match has to come early in its line. */
const PREVIEW_BEFORE = 10;
const PREVIEW_LENGTH = 240;

/** Folders that are searched only when they are asked for by name. */
const DEFAULT_EXCLUDE = /(^|\/)(node_modules|\.git)\//;

/** Throws a SyntaxError with a readable message when the pattern is invalid. */
export function compileQuery(query: SearchQuery): RegExp {
  let source = query.regex ? query.text : query.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (query.wholeWord) {
    // Not \b: words may have letters outside of ASCII.
    source = `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`;
  }
  const flags = `gm${query.caseSensitive ? '' : 'i'}`;
  if (!query.wholeWord) return new RegExp(source, flags);
  try {
    return new RegExp(source, `${flags}u`);
  } catch {
    // Escapes that are only allowed without the u flag.
    return new RegExp(source.replaceAll('\\p{L}\\p{N}_', '\\w'), flags);
  }
}

/** "src/**", "*.py" or "tests" as a test for paths without the leading slash. */
export function compilePatterns(patterns: string): RegExp[] {
  return patterns
    .split(',')
    .map((pattern) => pattern.trim().replace(/^\.?\//, ''))
    .filter(Boolean)
    .map((pattern) => {
      const source = pattern
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*\*\/?|\*|\?/g, (token) => (token === '*' ? '[^/]*' : token === '?' ? '[^/]' : token === '**/' ? '(?:.*/)?' : '.*'));
      // Without a slash the pattern may match a name anywhere in the tree.
      return new RegExp(pattern.includes('/') ? `^${source}(?:/|$)` : `(?:^|/)${source}(?:/|$)`, 'i');
    });
}

export function createPathFilter(query: Pick<SearchQuery, 'include' | 'exclude'>): (path: string) => boolean {
  const include = compilePatterns(query.include);
  const exclude = compilePatterns(query.exclude);
  return (path) => {
    const relative = path.slice(1);
    if (include.length > 0 ? !include.some((pattern) => pattern.test(relative)) : DEFAULT_EXCLUDE.test(relative)) return false;
    return !exclude.some((pattern) => pattern.test(relative));
  };
}

export function searchText(text: string, pattern: RegExp, limit = MAX_MATCHES_PER_FILE): SearchMatch[] {
  const matches: SearchMatch[] = [];
  let line = 1;
  let lineStart = 0;
  pattern.lastIndex = 0;
  for (let found = pattern.exec(text); found; found = pattern.exec(text)) {
    const offset = found.index;
    if (found[0] === '') {
      // An empty match can't be shown or replaced. Step over it.
      pattern.lastIndex++;
      if (pattern.lastIndex > text.length) break;
      continue;
    }
    for (let next = text.indexOf('\n', lineStart); next >= 0 && next < offset; next = text.indexOf('\n', lineStart)) {
      line++;
      lineStart = next + 1;
    }
    let lineEnd = text.indexOf('\n', offset);
    if (lineEnd < 0) lineEnd = text.length;
    matches.push({ line, column: offset - lineStart + 1, length: found[0].length, offset, ...preview(text, lineStart, lineEnd, offset, found[0].length) });
    if (matches.length >= limit) break;
  }
  return matches;
}

function preview(text: string, lineStart: number, lineEnd: number, offset: number, length: number) {
  const indent = /^[ \t]*/.exec(text.slice(lineStart, Math.min(lineEnd, lineStart + 200)))![0].length;
  const first = Math.min(lineStart + indent, offset);
  const from = offset - first > PREVIEW_BEFORE + 8 ? offset - PREVIEW_BEFORE : first;
  const lead = from > first ? '…' : '';
  const shown = text.slice(from, Math.min(lineEnd, from + PREVIEW_LENGTH)).replace(/\r$/, '');
  return {
    preview: lead + shown,
    previewStart: offset - from + lead.length,
    previewLength: Math.min(length, Math.max(0, shown.length - (offset - from))),
  };
}

/**
 * Replaces matches and returns the new text. With `offsets`, only those.
 * `$1` and `$&` work in regular expressions and mean themselves otherwise.
 */
export function replaceText(text: string, query: SearchQuery, replacement: string, offsets?: ReadonlySet<number>): string {
  const pattern = compileQuery(query);
  const insert = query.regex ? replacement.replace(/\\([nt\\])/g, (_, code: string) => ({ n: '\n', t: '\t' })[code] ?? '\\') : '';
  return text.replace(pattern, (...args: unknown[]) => {
    const match = args[0] as string;
    const hasGroups = typeof args.at(-1) === 'object';
    const offset = args.at(hasGroups ? -3 : -2) as number;
    if (match === '' || (offsets && !offsets.has(offset))) return match;
    if (!query.regex) return replacement;
    const groups = args.slice(1, hasGroups ? -3 : -2) as (string | undefined)[];
    const named = (hasGroups ? args.at(-1) : {}) as Record<string, string | undefined>;
    return insert.replace(/\$(?:(\$)|(&)|(\d{1,2})|<([^>]+)>)/g, (token, dollar, whole, digits: string | undefined, name: string | undefined) => {
      if (dollar) return '$';
      if (whole) return match;
      if (name) return named[name] ?? '';
      // "$12" is group 12 if there is one, else group 1 followed by "2".
      for (let length = digits!.length; length > 0; length--) {
        const index = Number(digits!.slice(0, length));
        if (index >= 1 && index <= groups.length) return (groups[index - 1] ?? '') + digits!.slice(length);
      }
      return token;
    });
  });
}
