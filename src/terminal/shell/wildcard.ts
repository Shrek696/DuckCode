import type { ProjectFs } from '../../vfs/types';
import { compareNames, joinPath, resolvePath } from '../../vfs/paths';

/**
 * File name patterns: * ? and [a-z]. A backslash takes the meaning of the next
 * character away. Matching never takes more than pattern times name steps,
 * whatever the two look like.
 */
type Token = { any: true } | { any?: false; matches(char: string): boolean };

const compiled = new Map<string, Token[]>();

function compile(pattern: string): Token[] {
  const cached = compiled.get(pattern);
  if (cached) return cached;
  const chars = [...pattern];
  const tokens: Token[] = [];
  for (let at = 0; at < chars.length; at++) {
    const char = chars[at]!;
    if (char === '*') {
      if (!tokens.at(-1)?.any) tokens.push({ any: true });
    } else if (char === '?') {
      tokens.push({ matches: () => true });
    } else if (char === '[') {
      const end = chars.indexOf(']', chars[at + 1] === '!' || chars[at + 1] === '^' ? at + 3 : at + 2);
      if (end < 0) {
        tokens.push({ matches: (other) => other === '[' });
      } else {
        tokens.push(oneOf(chars.slice(at + 1, end)));
        at = end;
      }
    } else {
      const literal = char === '\\' && at + 1 < chars.length ? chars[++at]! : char;
      tokens.push({ matches: (other) => other === literal });
    }
  }
  if (compiled.size > 200) compiled.clear();
  compiled.set(pattern, tokens);
  return tokens;
}

function oneOf(chars: string[]): Token {
  const negated = chars[0] === '!' || chars[0] === '^';
  const ranges: [string, string][] = [];
  for (let at = negated ? 1 : 0; at < chars.length; at++) {
    if (chars[at + 1] === '-' && at + 2 < chars.length) {
      ranges.push([chars[at]!, chars[at + 2]!]);
      at += 2;
    } else {
      ranges.push([chars[at]!, chars[at]!]);
    }
  }
  return { matches: (char) => ranges.some(([from, to]) => char >= from && char <= to) !== negated };
}

export function matchName(pattern: string, name: string): boolean {
  const tokens = compile(pattern);
  const chars = [...name];
  let token = 0;
  let at = 0;
  /** Where to go on when the last * has to take one more character. */
  let star = -1;
  let starAt = 0;
  while (at < chars.length) {
    const current = tokens[token];
    if (current?.any) {
      star = token++;
      starAt = at;
    } else if (current && current.matches(chars[at]!)) {
      token++;
      at++;
    } else if (star >= 0) {
      token = star + 1;
      at = ++starAt;
    } else {
      return false;
    }
  }
  while (tokens[token]?.any) token++;
  return token === tokens.length;
}

export const escapePattern = (text: string): string => text.replace(/[\\*?[\]]/g, '\\$&');
const unescapePattern = (text: string): string => text.replace(/\\(.)/gs, '$1');
const isPattern = (text: string): boolean => /[*?[]/.test(text.replace(/\\./gs, ''));

/** Paths that match, written the way the pattern was. Empty when there are none. */
export function expandPattern(fs: ProjectFs, cwd: string, pattern: string): string[] {
  const absolute = pattern.startsWith('/');
  const segments = pattern.split('/').filter((segment) => segment !== '');
  let found: { path: string; shown: string }[] = [{ path: absolute ? '/' : cwd, shown: absolute ? '/' : '' }];
  segments.forEach((segment, index) => {
    const last = index === segments.length - 1;
    const step = (shown: string, name: string): string => shown + name + (last ? '' : '/');
    found = found.flatMap(({ path, shown }) => {
      if (segment === '**') {
        const below = fs.walk(path).filter((stat) => (last || stat.kind === 'dir') && !/\/\./.test(stat.path.slice(path.length)));
        const inside = below.map((stat) => {
          const name = stat.path.slice(path === '/' ? 1 : path.length + 1);
          return { path: stat.path, shown: step(shown, name) };
        });
        return last ? inside : [{ path, shown }, ...inside];
      }
      if (!isPattern(segment)) {
        const name = unescapePattern(segment);
        const next = resolvePath(name, path);
        const stat = fs.stat(next);
        return stat && (last || stat.kind === 'dir') ? [{ path: next, shown: step(shown, name) }] : [];
      }
      return fs
        .list(path)
        .filter((stat) => (last || stat.kind === 'dir') && (segment.startsWith('.') || !stat.name.startsWith('.')) && matchName(segment, stat.name))
        .map((stat) => ({ path: joinPath(path, stat.name), shown: step(shown, stat.name) }));
    });
  });
  return [...new Set(found.map(({ shown }) => shown))].sort(compareNames);
}
