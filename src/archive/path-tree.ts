import { dirname } from '../vfs/paths';

/**
 * Turns a list of paths into something a file system can hold: every path once,
 * and no name that is a file and a folder at the same time.
 */
export class PathTree {
  readonly #files = new Set<string>();
  readonly #dirs = new Set<string>();

  /** Returns why the file can't be added, or null when it was. */
  addFile(path: string): string | null {
    if (this.#files.has(path)) return 'Another file has the same path.';
    if (this.#dirs.has(path)) return 'A folder has the same path.';
    const problem = this.addDir(dirname(path));
    if (!problem) this.#files.add(path);
    return problem;
  }

  /** Adds a folder together with the folders it is in. */
  addDir(path: string): string | null {
    const missing: string[] = [];
    for (let at = path; at !== '/' && !this.#dirs.has(at); at = dirname(at)) {
      if (this.#files.has(at)) return 'A file has the same path as its folder.';
      missing.push(at);
    }
    for (const dir of missing) this.#dirs.add(dir);
    return null;
  }

  dirs(): string[] {
    return [...this.#dirs].sort();
  }
}

/** Reasons from different places, all written as a sentence. */
export function sentence(reason: string): string {
  return /[.!?]$/.test(reason) ? reason : `${reason}.`;
}
