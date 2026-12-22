import type { FileChange, FileContent, FileSnapshot, Unsubscribe } from '../shared/types';
import {
  basename,
  compareNames,
  dirname,
  isWithin,
  joinPath,
  resolvePath,
} from './paths';
import {
  FS_LIMITS,
  FsError,
  type ApplyReport,
  type ChangeOrigin,
  type FileKind,
  type FileStat,
  type FsEvent,
  type MoveOptions,
  type MutateOptions,
  type ProjectFs,
  type WriteOptions,
} from './types';

interface Node {
  path: string;
  kind: FileKind;
  content: FileContent;
  size: number;
  mtime: number;
}

/** Text above this size stays as bytes: no editor should open it as a document. */
const MAX_TEXT_BYTES = 8 * 1024 * 1024;

const strictDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const encoder = new TextEncoder();

/** UTF-8 length without allocating the encoded bytes. */
export function utf8Length(text: string): number {
  let bytes = text.length;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) continue;
    if (code < 0x800) bytes += 1;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      bytes += 2;
      i++;
    } else bytes += 2;
  }
  return bytes;
}

/** Bytes that are valid UTF-8 without NULs become text, losslessly. */
export function toStoredContent(content: FileContent): FileContent {
  if (typeof content === 'string') return content;
  if (content.byteLength > MAX_TEXT_BYTES || content.includes(0)) return content;
  try {
    return strictDecoder.decode(content);
  } catch {
    return content;
  }
}

export class MemoryFs implements ProjectFs {
  readonly projectId: string;
  #version = 0;
  #bytes = 0;
  #nodes = new Map<string, Node>();
  #children = new Map<string, Set<string>>();
  #listeners = new Set<(events: FsEvent[]) => void>();
  #batch: FsEvent[] | null = null;

  constructor(projectId: string, initial?: FileSnapshot) {
    this.projectId = projectId;
    this.#nodes.set('/', { path: '/', kind: 'dir', content: '', size: 0, mtime: Date.now() });
    this.#children.set('/', new Set());
    if (initial) this.#load(initial);
  }

  get version(): number {
    return this.#version;
  }

  /** Total size of all files in bytes. */
  get totalBytes(): number {
    return this.#bytes;
  }

  get fileCount(): number {
    return this.#nodes.size - 1;
  }

  exists(path: string): boolean {
    return this.#nodes.has(resolvePath(path));
  }

  stat(path: string): FileStat | null {
    const node = this.#nodes.get(resolvePath(path));
    return node ? toStat(node) : null;
  }

  list(dir: string): FileStat[] {
    const node = this.#need(dir);
    if (node.kind !== 'dir') throw new FsError('ENOTDIR', node.path, `${node.path} is a file.`);
    return this.#sortedChildren(node.path).map(toStat);
  }

  walk(dir = '/'): FileStat[] {
    const start = this.#need(dir);
    if (start.kind !== 'dir') throw new FsError('ENOTDIR', start.path, `${start.path} is a file.`);
    const out: FileStat[] = [];
    const visit = (path: string): void => {
      for (const child of this.#sortedChildren(path)) {
        out.push(toStat(child));
        if (child.kind === 'dir') visit(child.path);
      }
    };
    visit(start.path);
    return out;
  }

  read(path: string): FileContent {
    return this.#needFile(path).content;
  }

  readText(path: string): string {
    const { content } = this.#needFile(path);
    return typeof content === 'string' ? content : new TextDecoder().decode(content);
  }

  readBytes(path: string): Uint8Array {
    const { content } = this.#needFile(path);
    return typeof content === 'string' ? encoder.encode(content) : content.slice();
  }

  writeFile(input: string, content: FileContent, options: WriteOptions = {}): void {
    const path = resolvePath(input);
    if (path === '/') throw new FsError('EISDIR', path, 'The project root is a folder.');
    const existing = this.#nodes.get(path);
    if (existing?.kind === 'dir') throw new FsError('EISDIR', path, `${path} is a folder.`);

    const stored = toStoredContent(content);
    const size = typeof stored === 'string' ? utf8Length(stored) : stored.byteLength;
    if (existing && existing.content === stored) return;
    this.#checkSize(path, size, existing?.size ?? 0);

    const origin = options.origin ?? 'user';
    if (existing) {
      existing.content = stored;
      this.#bytes += size - existing.size;
      existing.size = size;
      existing.mtime = Date.now();
      this.#emit({ type: 'update', path, kind: 'file', origin });
      return;
    }
    this.batch(() => {
      this.#ensureParent(path, options.createParents ?? true, origin);
      this.#insert({ path, kind: 'file', content: stored, size, mtime: Date.now() });
      this.#emit({ type: 'create', path, kind: 'file', origin });
    });
  }

  mkdir(input: string, options: MutateOptions & { recursive?: boolean } = {}): void {
    const path = resolvePath(input);
    const existing = this.#nodes.get(path);
    if (existing) {
      if (existing.kind === 'dir' && options.recursive) return;
      throw new FsError('EEXIST', path, `${path} already exists.`);
    }
    const origin = options.origin ?? 'user';
    this.batch(() => {
      this.#ensureParent(path, options.recursive ?? false, origin);
      this.#insert({ path, kind: 'dir', content: '', size: 0, mtime: Date.now() });
      this.#emit({ type: 'create', path, kind: 'dir', origin });
    });
  }

  move(fromInput: string, toInput: string, options: MoveOptions = {}): void {
    const from = resolvePath(fromInput);
    const to = resolvePath(toInput);
    const node = this.#need(from);
    if (from === '/') throw new FsError('EINVAL', from, 'The project root can’t be moved.');
    if (from === to) return;
    if (node.kind === 'dir' && isWithin(to, from)) {
      throw new FsError('EINVAL', to, 'A folder can’t be moved into itself.');
    }
    const origin = options.origin ?? 'user';
    this.batch(() => {
      this.#clearDestination(to, node.kind, options);
      this.#ensureParent(to, true, origin);
      const moved = [node, ...this.#descendants(from)];
      for (const item of moved) this.#detach(item);
      for (const item of moved) {
        item.path = to + item.path.slice(from.length);
        this.#insert(item);
      }
      this.#emit({ type: 'move', from, path: to, kind: node.kind, origin });
    });
  }

  copy(fromInput: string, toInput: string, options: MoveOptions = {}): void {
    const from = resolvePath(fromInput);
    const to = resolvePath(toInput);
    const node = this.#need(from);
    if (from === to) throw new FsError('EEXIST', to, 'Source and destination are the same.');
    if (node.kind === 'dir' && isWithin(to, from)) {
      throw new FsError('EINVAL', to, 'A folder can’t be copied into itself.');
    }
    const origin = options.origin ?? 'user';
    const sources = [node, ...this.#descendants(from)];
    const bytes = sources.reduce((sum, item) => sum + item.size, 0);
    this.#checkSize(to, bytes, 0, FS_LIMITS.maxProjectBytes);
    this.batch(() => {
      this.#clearDestination(to, node.kind, options);
      this.#ensureParent(to, true, origin);
      const now = Date.now();
      for (const item of sources) {
        const path = to + item.path.slice(from.length);
        this.#insert({ ...item, path, mtime: now });
        this.#emit({ type: 'create', path, kind: item.kind, origin });
      }
    });
  }

  remove(input: string, options: MutateOptions & { recursive?: boolean } = {}): void {
    const path = resolvePath(input);
    if (path === '/') throw new FsError('EINVAL', path, 'The project root can’t be deleted.');
    const node = this.#need(path);
    const below = this.#descendants(path);
    if (node.kind === 'dir' && below.length > 0 && !options.recursive) {
      throw new FsError('ENOTEMPTY', path, `${path} isn’t empty.`);
    }
    for (const item of below) this.#detach(item);
    this.#detach(node);
    this.#emit({ type: 'delete', path, kind: node.kind, origin: options.origin ?? 'user' });
  }

  snapshot(): FileSnapshot {
    const files: FileSnapshot['files'] = [];
    const dirs: string[] = [];
    for (const node of this.#nodes.values()) {
      if (node.path === '/') continue;
      if (node.kind === 'dir') dirs.push(node.path);
      else files.push({ path: node.path, content: node.content });
    }
    files.sort((a, b) => compareNames(a.path, b.path));
    dirs.sort(compareNames);
    return { files, dirs };
  }

  applyChanges(changes: FileChange[], origin: ChangeOrigin = 'runtime'): ApplyReport {
    const report: ApplyReport = { written: 0, deleted: 0, rejected: [] };
    this.batch(() => {
      for (const change of changes) {
        try {
          if (change.type === 'write') {
            this.writeFile(change.path, change.content, { origin });
            report.written++;
          } else if (change.type === 'mkdir') {
            this.mkdir(change.path, { recursive: true, origin });
          } else if (this.exists(change.path)) {
            this.remove(change.path, { recursive: true, origin });
            report.deleted++;
          }
        } catch (error) {
          report.rejected.push({
            path: String(change.path),
            reason: error instanceof Error ? error.message : 'Unknown error',
          });
        }
      }
    });
    return report;
  }

  subscribe(listener: (events: FsEvent[]) => void): Unsubscribe {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Groups every change made in `work` into a single notification. */
  batch(work: () => void): void {
    if (this.#batch) {
      work();
      return;
    }
    const events: FsEvent[] = [];
    this.#batch = events;
    try {
      work();
    } finally {
      this.#batch = null;
      if (events.length > 0) this.#notify(events);
    }
  }

  flush(): Promise<void> {
    return Promise.resolve();
  }

  #load(initial: FileSnapshot): void {
    for (const dir of initial.dirs) {
      const path = resolvePath(dir);
      if (this.#nodes.has(path)) continue;
      this.#ensureParent(path, true, 'import');
      this.#insert({ path, kind: 'dir', content: '', size: 0, mtime: Date.now() });
    }
    for (const file of initial.files) this.writeFile(file.path, file.content, { origin: 'import' });
    this.#version = 0;
  }

  #need(input: string): Node {
    const path = resolvePath(input);
    const node = this.#nodes.get(path);
    if (!node) throw new FsError('ENOENT', path, `${path} doesn’t exist.`);
    return node;
  }

  #needFile(input: string): Node {
    const node = this.#need(input);
    if (node.kind === 'dir') throw new FsError('EISDIR', node.path, `${node.path} is a folder.`);
    return node;
  }

  #sortedChildren(path: string): Node[] {
    const nodes = [...(this.#children.get(path) ?? [])].map((child) => this.#nodes.get(child)!);
    return nodes.sort((a, b) =>
      a.kind === b.kind ? compareNames(basename(a.path), basename(b.path)) : a.kind === 'dir' ? -1 : 1,
    );
  }

  #descendants(path: string): Node[] {
    const out: Node[] = [];
    const visit = (dir: string): void => {
      for (const child of this.#children.get(dir) ?? []) {
        out.push(this.#nodes.get(child)!);
        visit(child);
      }
    };
    visit(path);
    return out;
  }

  #ensureParent(path: string, create: boolean, origin: ChangeOrigin): void {
    const parent = dirname(path);
    const node = this.#nodes.get(parent);
    if (node) {
      if (node.kind !== 'dir') throw new FsError('ENOTDIR', parent, `${parent} is a file.`);
      return;
    }
    if (!create) throw new FsError('ENOENT', parent, `${parent} doesn’t exist.`);
    this.#ensureParent(parent, true, origin);
    this.#insert({ path: parent, kind: 'dir', content: '', size: 0, mtime: Date.now() });
    this.#emit({ type: 'create', path: parent, kind: 'dir', origin });
  }

  #clearDestination(path: string, kind: FileKind, options: MoveOptions): void {
    const target = this.#nodes.get(path);
    if (!target) return;
    if (!options.overwrite || target.kind !== 'file' || kind !== 'file') {
      throw new FsError('EEXIST', path, `${path} already exists.`);
    }
    this.remove(path, { origin: options.origin });
  }

  #checkSize(path: string, size: number, replaced: number, perFile = FS_LIMITS.maxFileBytes): void {
    if (size > perFile) {
      throw new FsError('EFBIG', path, `${basename(path)} is larger than ${perFile >> 20} MB.`);
    }
    if (this.#bytes + size - replaced > FS_LIMITS.maxProjectBytes) {
      throw new FsError('ENOSPC', path, `A project can hold ${FS_LIMITS.maxProjectBytes >> 20} MB.`);
    }
  }

  #insert(node: Node): void {
    if (this.#nodes.size > FS_LIMITS.maxFiles) {
      throw new FsError('ENOSPC', node.path, `A project can hold ${FS_LIMITS.maxFiles} files.`);
    }
    this.#nodes.set(node.path, node);
    this.#bytes += node.size;
    if (node.kind === 'dir' && !this.#children.has(node.path)) {
      this.#children.set(node.path, new Set());
    }
    this.#children.get(dirname(node.path))?.add(node.path);
  }

  #detach(node: Node): void {
    this.#nodes.delete(node.path);
    this.#bytes -= node.size;
    if (node.kind === 'dir') this.#children.delete(node.path);
    this.#children.get(dirname(node.path))?.delete(node.path);
  }

  #emit(event: FsEvent): void {
    this.#version++;
    if (this.#batch) this.#batch.push(event);
    else this.#notify([event]);
  }

  #notify(events: FsEvent[]): void {
    for (const listener of [...this.#listeners]) listener(events);
  }
}

function toStat(node: Node): FileStat {
  return {
    path: node.path,
    name: node.path === '/' ? '/' : basename(node.path),
    kind: node.kind,
    size: node.size,
    mtime: node.mtime,
    binary: typeof node.content !== 'string',
  };
}

export { joinPath };
