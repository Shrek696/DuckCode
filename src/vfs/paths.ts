import { FS_LIMITS, FsError } from './types';

/**
 * Every path in DuckCode is absolute, POSIX style and normalised.
 *
 * Two doors lead here, and they are deliberately different:
 *  - `resolvePath` is for people. "../lib" from "/src" is fine and stops at "/".
 *  - `sanitizeUntrustedPath` is for archives, repositories and programs. Any
 *    attempt to climb is refused, never corrected.
 */

/** C0 and C1 controls plus the bidi overrides used to disguise file names. */
const FORBIDDEN_CHARS = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/;

export function resolvePath(input: string, cwd = '/'): string {
  const raw = input.startsWith('/') ? input : `${cwd}/${input}`;
  const parts: string[] = [];
  for (const part of raw.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      parts.pop();
      continue;
    }
    const problem = nameProblem(part);
    if (problem) throw new FsError('EINVAL', input, `“${part}” ${problem}`);
    parts.push(part);
  }
  if (parts.length > FS_LIMITS.maxDepth) {
    throw new FsError('EINVAL', input, `Folders can be nested ${FS_LIMITS.maxDepth} levels deep.`);
  }
  const path = `/${parts.join('/')}`;
  if (path.length > FS_LIMITS.maxPathLength) {
    throw new FsError('EINVAL', input, `Paths can be ${FS_LIMITS.maxPathLength} characters long.`);
  }
  return path;
}

export type SanitizedPath = { ok: true; path: string } | { ok: false; reason: string };

export function sanitizeUntrustedPath(name: string): SanitizedPath {
  if (typeof name !== 'string' || name === '') return { ok: false, reason: 'Empty name' };
  if (name.length > FS_LIMITS.maxPathLength * 4) return { ok: false, reason: 'Path is too long' };
  // Archives written on Windows sometimes use backslashes as separators.
  const unified = name.normalize('NFC').replace(/\\/g, '/');
  if (unified.startsWith('/')) return { ok: false, reason: 'Absolute path' };
  if (/^[a-zA-Z]:/.test(unified)) return { ok: false, reason: 'Drive letter' };

  const parts: string[] = [];
  for (const part of unified.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') return { ok: false, reason: 'Climbs out of the project' };
    const problem = nameProblem(part);
    if (problem) return { ok: false, reason: `A name in the path ${problem}` };
    parts.push(part);
  }
  if (parts.length === 0) return { ok: false, reason: 'Empty name' };
  if (parts.length > FS_LIMITS.maxDepth) return { ok: false, reason: 'Nested too deeply' };
  const path = `/${parts.join('/')}`;
  if (path.length > FS_LIMITS.maxPathLength) return { ok: false, reason: 'Path is too long' };
  return { ok: true, path };
}

/** Explains what is wrong with a single file or folder name, or returns null. */
export function nameProblem(name: string): string | null {
  if (name === '' || name.trim() === '') return 'needs at least one character.';
  if (name === '.' || name === '..') return 'is reserved.';
  if (name.includes('/') || name.includes('\\')) return 'can’t contain a slash.';
  if (FORBIDDEN_CHARS.test(name)) return 'contains an invisible control character.';
  if (name !== name.trim()) return 'can’t start or end with a space.';
  if (name.length > FS_LIMITS.maxNameLength) {
    return `can be ${FS_LIMITS.maxNameLength} characters long.`;
  }
  return null;
}

export function dirname(path: string): string {
  const index = path.lastIndexOf('/');
  return index <= 0 ? '/' : path.slice(0, index);
}

export function basename(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** Lower case with the dot (".py"), or "" when there is none. */
export function extname(path: string): string {
  const name = basename(path);
  const index = name.lastIndexOf('.');
  return index <= 0 ? '' : name.slice(index).toLowerCase();
}

export function joinPath(dir: string, name: string): string {
  return dir === '/' ? `/${name}` : `${dir}/${name}`;
}

/** True for `path === dir` and for everything below it. */
export function isWithin(path: string, dir: string): boolean {
  return dir === '/' || path === dir || path.startsWith(`${dir}/`);
}

/** "/src/app.ts" → "src/app.ts", for display. */
export function displayPath(path: string): string {
  return path === '/' ? '/' : path.slice(1);
}

/** "main.py" → "main copy.py" → "main copy 2.py" */
export function nextFreeName(name: string, taken: (candidate: string) => boolean): string {
  if (!taken(name)) return name;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  const base = stem.replace(/ copy( \d+)?$/, '');
  for (let n = 1; ; n++) {
    const candidate = `${base} copy${n === 1 ? '' : ` ${n}`}${ext}`;
    if (!taken(candidate)) return candidate;
  }
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

export function compareNames(a: string, b: string): number {
  return collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
}
