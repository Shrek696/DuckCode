import type { FileChange, FileSnapshot } from '../../shared/types';
import { FS_LIMITS } from '../../vfs/types';

/**
 * The project as folders and files inside Emscripten's file system, which is
 * what Python and PHP see. Finds out what a program changed.
 */

/** Where the project is mounted. The root itself also holds /lib, /tmp and /dev. */
export const ROOT = '/project';

/** While a program runs, written files are reported at most this often. */
const SYNC_INTERVAL_MS = 250;

const DIRECTORY = -1;
/** Written in the same millisecond as the last look at it, so look again. */
const UNSURE = -2;

export interface MemoryNode {
  mode: number;
  mtime: number;
  usedBytes: number;
  /** Bytes of a file, or children of a folder by name. */
  contents: Uint8Array | Record<string, MemoryNode>;
  parent: MemoryNode;
}

interface Stream {
  flags: number;
  node: MemoryNode;
}

/** The part of Emscripten's FS that is used here. */
export interface EmscriptenFs {
  mkdirTree(path: string): void;
  writeFile(path: string, data: string | Uint8Array): void;
  chdir(path: string): void;
  lookupPath(path: string): { node: MemoryNode };
  isDir(mode: number): boolean;
  isFile(mode: number): boolean;
  filesystems: { MEMFS: { ops_table: { file: { stream: { close?: (stream: Stream) => void } } } } };
}

export class ProjectFiles {
  readonly #fs: EmscriptenFs;
  readonly #report: (changes: FileChange[]) => void;
  readonly #warn: (text: string) => void;
  /** Path → time of the last known change, or DIRECTORY. */
  readonly #known = new Map<string, number>();
  #root!: MemoryNode;
  #syncedAt = 0;

  constructor(fs: EmscriptenFs, report: (changes: FileChange[]) => void, warn: (text: string) => void) {
    this.#fs = fs;
    this.#report = report;
    this.#warn = warn;
  }

  mount({ files, dirs }: FileSnapshot, cwd: string): void {
    this.#fs.mkdirTree(ROOT);
    for (const dir of dirs) this.#fs.mkdirTree(ROOT + dir);
    for (const { path, content } of files) {
      const slash = path.lastIndexOf('/');
      if (slash > 0) this.#fs.mkdirTree(ROOT + path.slice(0, slash));
      this.#fs.writeFile(ROOT + path, content);
    }
    this.#root = this.#fs.lookupPath(ROOT).node;
    // An old date for everything that is there already, so that every later
    // change stands out, however quickly it follows.
    this.#walk((path, node) => {
      const isFile = this.#fs.isFile(node.mode);
      if (isFile) node.mtime = Math.min(node.mtime, Date.now() - 1000);
      this.#known.set(path, isFile ? node.mtime : DIRECTORY);
    });
    this.#fs.mkdirTree(ROOT + cwd);
    this.#fs.chdir(ROOT + cwd);
    this.#watch();
  }

  /** Reports everything that changed since the last time. */
  sync(): void {
    const now = Date.now();
    this.#syncedAt = now;
    const seen = new Set<string>();
    const deleted: FileChange[] = [];
    const written: FileChange[] = [];
    this.#walk((path, node) => {
      const isFile = this.#fs.isFile(node.mode);
      const known = this.#known.get(path);
      const time = isFile ? node.mtime : DIRECTORY;
      seen.add(path);
      if (known === time) return;
      if (known !== undefined && (known === DIRECTORY) === isFile) deleted.push({ type: 'delete', path });
      this.#known.set(path, isFile && time >= now ? UNSURE : time);
      if (!isFile) written.push({ type: 'mkdir', path });
      else if (node.usedBytes > FS_LIMITS.maxFileBytes) this.#warn(tooLarge(path, node.usedBytes));
      else written.push({ type: 'write', path, content: copyOf(node) });
    });
    for (const path of this.#known.keys()) {
      if (seen.has(path)) continue;
      this.#known.delete(path);
      // Deleting a folder already covers what was in it.
      const parent = path.slice(0, path.lastIndexOf('/'));
      if (parent === '' || seen.has(parent)) deleted.push({ type: 'delete', path });
    }
    if (deleted.length + written.length > 0) this.#report([...deleted, ...written]);
  }

  /** Reports files soon after they were written, also while the program goes on. */
  #watch(): void {
    const WRITABLE = 3;
    this.#fs.filesystems.MEMFS.ops_table.file.stream.close = ({ flags, node }) => {
      if ((flags & WRITABLE) === 0 || Date.now() - this.#syncedAt < SYNC_INTERVAL_MS) return;
      if (this.#contains(node)) this.sync();
    };
  }

  #contains(node: MemoryNode): boolean {
    for (let current = node; ; current = current.parent) {
      if (current === this.#root) return true;
      if (current.parent === current) return false;
    }
  }

  #walk(visit: (path: string, node: MemoryNode) => void): void {
    const enter = (folder: MemoryNode, prefix: string): void => {
      for (const [name, node] of Object.entries(folder.contents as Record<string, MemoryNode>)) {
        // The project's file system stores names in composed form.
        const path = `${prefix}/${name.normalize('NFC')}`;
        const isDir = this.#fs.isDir(node.mode);
        // Links and devices have no counterpart in a project.
        if (!isDir && !this.#fs.isFile(node.mode)) continue;
        visit(path, node);
        if (isDir) enter(node, path);
      }
    };
    enter(this.#root, '');
  }
}

/** What programs write arrives as signed bytes, so this makes sure of the type. */
function copyOf(node: MemoryNode): Uint8Array {
  const { buffer, byteOffset } = node.contents as Uint8Array;
  return new Uint8Array(buffer, byteOffset, node.usedBytes).slice();
}

function tooLarge(path: string, bytes: number): string {
  const size = Math.round(bytes / 1024 / 1024);
  return `${path} has ${size} MB and was not kept. A file in a project can hold ${FS_LIMITS.maxFileBytes >> 20} MB.\n`;
}
