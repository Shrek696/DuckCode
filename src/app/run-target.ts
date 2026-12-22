import type { RuntimeDescriptor } from '../runtime/types';
import { basename, dirname, extname, resolvePath } from '../vfs/paths';
import type { RunTarget } from '../vfs/db';
import type { ProjectFs } from '../vfs/types';

/** Decides what the Run button does, so that it is right without any setup. */

export type Target =
  | { kind: 'page'; path: string }
  | { kind: 'program'; path: string; runtime: RuntimeDescriptor }
  | { kind: 'none'; reason: string };

type FindRuntime = (path: string) => RuntimeDescriptor | null;

const PAGE = /\.html?$/i;
const PAGE_PARTS = new Set(['.css', '.scss', '.less', '.svg', '.png', '.jpg', '.jpeg', '.gif', '.webp']);
const SCRIPTS = ['.js', '.mjs', '.jsx', '.ts', '.mts', '.tsx'];
const IGNORED = /\/(node_modules|dist|build|\.git)\//;
const MAIN_NAMES = ['main', 'index', 'app', 'program', 'queries', 'database', 'schema'];

export function resolveTarget(
  fs: ProjectFs,
  setting: RunTarget,
  active: string | null,
  findRuntime: FindRuntime,
): Target {
  if (setting.type !== 'auto' && fs.exists(setting.path)) {
    if (setting.type === 'preview') return { kind: 'page', path: setting.path };
    const runtime = findRuntime(setting.path);
    if (runtime) return { kind: 'program', path: setting.path, runtime };
  }

  const pages = findPages(fs);
  const home = pages[0];
  if (active && fs.exists(active)) {
    if (PAGE.test(active)) return { kind: 'page', path: active };
    const extension = extname(active);
    if (SCRIPTS.includes(extension)) {
      const page = pages.find((candidate) => scriptsOfPage(fs, candidate).has(active));
      if (page) return { kind: 'page', path: page };
    }
    if (PAGE_PARTS.has(extension) && home) return { kind: 'page', path: home };
    const runtime = findRuntime(active);
    if (runtime) return { kind: 'program', path: active, runtime };
  }

  if (home) return { kind: 'page', path: home };
  const program = findMain(fs, findRuntime);
  if (program) return { kind: 'program', path: program, runtime: findRuntime(program)! };
  return {
    kind: 'none',
    reason: active
      ? `${basename(active)} can be edited here, but not run.`
      : 'There is nothing to run yet. Add a file such as main.py, main.js or index.html.',
  };
}

/** Pages of the project, the most likely start page first. */
export function findPages(fs: ProjectFs): string[] {
  return fs
    .walk()
    .filter((stat) => stat.kind === 'file' && PAGE.test(stat.path) && !IGNORED.test(stat.path))
    .map((stat) => stat.path)
    .sort((a, b) => rankPage(a) - rankPage(b) || a.localeCompare(b));
}

const rankPage = (path: string): number => path.split('/').length * 2 + (/\/index\.html?$/i.test(path) ? 0 : 1);

/** Files that can be started, the most likely main program first. */
export function findPrograms(fs: ProjectFs, findRuntime: FindRuntime): string[] {
  const rank = (path: string): number => {
    const name = basename(path).slice(0, -extname(path).length).toLowerCase();
    const known = MAIN_NAMES.indexOf(name);
    return (known < 0 ? MAIN_NAMES.length : known) + (path.split('/').length - 2) * 3;
  };
  return fs
    .walk()
    .filter((stat) => stat.kind === 'file' && !stat.binary && !IGNORED.test(stat.path) && findRuntime(stat.path))
    .filter((stat) => !/\.(h|hpp|hh|hxx|d\.ts)$/i.test(stat.path))
    .map((stat) => stat.path)
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

function findMain(fs: ProjectFs, findRuntime: FindRuntime): string | undefined {
  return findPrograms(fs, findRuntime)[0];
}

/** Scripts a page loads, directly or through imports. */
export function scriptsOfPage(fs: ProjectFs, page: string): Set<string> {
  const found = new Set<string>();
  const read = (path: string): string => {
    const stat = fs.stat(path);
    return stat?.kind === 'file' && !stat.binary && stat.size < 1_000_000 ? fs.readText(path) : '';
  };
  const visit = (specifier: string, from: string): void => {
    const path = locate(fs, specifier, from);
    if (!path || found.has(path) || found.size > 500) return;
    found.add(path);
    for (const match of read(path).matchAll(/(?:\bfrom|\bimport)\s*\(?\s*(['"])([^'"\n]+)\1/g)) visit(match[2]!, path);
  };
  const source = read(page);
  for (const match of source.matchAll(/<script\b[^>]*?\bsrc\s*=\s*(['"]?)([^'"\s>]+)\1/gi)) visit(match[2]!, page);
  for (const match of source.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*(['"])(\.{0,2}\/[^'"\n]+)\1/g)) visit(match[2]!, page);
  return found;
}

function locate(fs: ProjectFs, specifier: string, from: string): string | null {
  if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(specifier)) return null;
  let path: string;
  try {
    path = resolvePath(specifier.replace(/[?#].*$/, ''), dirname(from));
  } catch {
    return null;
  }
  if (fs.stat(path)?.kind === 'file') return path;
  // "./app.js" may mean app.ts, and "./app" app.js.
  const bare = path.replace(/\.(m?js|jsx)$/, '');
  return SCRIPTS.map((extension) => bare + extension).find((candidate) => fs.stat(candidate)?.kind === 'file') ?? null;
}
