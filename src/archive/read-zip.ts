import { Inflate } from 'fflate';
import type { FileEntry } from '../shared/types';
import { toStoredContent } from '../vfs/memory-fs';
import { isWithin, sanitizeUntrustedPath } from '../vfs/paths';
import { crc32 } from './crc32';
import {
  AES,
  CENTRAL_HEADER,
  DEFLATED,
  DIRECTORY_END,
  DIRECTORY_SIGNATURE,
  DOS_DIR,
  FLAG_ENCRYPTED,
  FLAG_MASKED,
  LOCAL_HEADER,
  STORED,
  TYPE_DIR,
  TYPE_FILE,
  TYPE_LINK,
  TYPE_MASK,
  ZIP64_END,
  ZIP64_LOCATOR,
} from './format';
import { checkArchiveSize, inMegabytes } from './limits';
import { decodeName, findExtra } from './names';
import { PathTree, sentence } from './path-tree';
import { ARCHIVE_LIMITS, ArchiveError, type ArchiveImport, type ArchiveLimits, type SkippedEntry } from './types';

/**
 * Reads a ZIP file nobody has checked. The archive decides nothing: sizes are
 * counted while inflating, names go through the same door as everything else
 * from outside, and what can't be a plain file or folder is left out.
 */

/** One entry of the table of contents. The numbers in it may all be lies. */
interface Entry {
  name: string;
  flags: number;
  method: number;
  crc: number;
  packedSize: number;
  /** Where the local header starts, counted from the start of the bytes. */
  at: number;
  attributes: number;
}

interface Directory {
  start: number;
  end: number;
  /** Length of whatever comes before the archive itself. */
  shift: number;
}

const DAMAGED = 'This ZIP file is damaged or incomplete. Download it again, or pack it again.';
const UINT32_MAX = 0xffffffff;
/** 1 byte of deflated data becomes 1032 at most, so this bounds what one step can produce. */
const INFLATE_STEP = 8 * 1024;

const METHODS: Record<number, string> = { 9: 'Deflate64', 12: 'bzip2', 14: 'LZMA', 93: 'Zstandard', 95: 'xz', 98: 'PPMd' };

export function unpack(bytes: Uint8Array, custom: Partial<ArchiveLimits> = {}): ArchiveImport {
  const limits = { ...ARCHIVE_LIMITS, ...custom };
  checkArchiveSize(bytes, limits);

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tree = new PathTree();
  const skipped: SkippedEntry[] = [];
  const wanted: { entry: Entry; path: string }[] = [];
  let count = 0;
  for (const entry of readDirectory(bytes, view, findDirectory(bytes, view))) {
    if (isJunk(entry.name)) continue;
    if (++count > limits.maxEntries) {
      throw new ArchiveError(
        'too-many-files',
        `This ZIP file holds more than ${limits.maxEntries.toLocaleString('en')} files. Pack it again without folders such as node_modules.`,
      );
    }
    const reason = place(entry, tree, wanted);
    if (reason !== null) skipped.push({ name: entry.name, reason: sentence(reason) });
  }

  const files = extract(bytes, view, wanted, limits);
  const dirs = tree.dirs();
  if (files.length === 0 && dirs.length === 0) {
    const [first] = skipped;
    throw new ArchiveError(
      'empty',
      first ? `Nothing in this ZIP file can be used. ${first.name.slice(0, 100)}: ${first.reason}` : 'This ZIP file is empty.',
    );
  }
  return { ...withoutRoot(files, dirs), skipped };
}

/** Adds an entry to the files or folders to be. Returns why it can't be used, or null. */
function place(entry: Entry, tree: PathTree, wanted: { entry: Entry; path: string }[]): string | null {
  const { name, flags, method, attributes, packedSize } = entry;
  const type = (attributes >>> 16) & TYPE_MASK;
  const isDir = /[\\/]$/.test(name) || type === TYPE_DIR || ((attributes & DOS_DIR) !== 0 && packedSize === 0);
  if (!isDir && (flags & (FLAG_ENCRYPTED | FLAG_MASKED) || method === AES)) {
    throw new ArchiveError(
      'encrypted',
      'This ZIP file is protected with a password. Unpack it on your computer and open the folder instead.',
    );
  }
  // The folder everything is in, written out: "./".
  if (isDir && /^\.?[\\/]$/.test(name)) return null;
  if (type === TYPE_LINK) return 'Symbolic links are left out';
  if (!isDir && type !== 0 && type !== TYPE_FILE) return 'Not a regular file';

  const safe = sanitizeUntrustedPath(name);
  if (!safe.ok) return safe.reason;
  if (isDir) return tree.addDir(safe.path);
  if (method !== STORED && method !== DEFLATED) {
    return `Packed in a way DuckCode can’t read (${METHODS[method] ?? `method ${method}`})`;
  }
  const problem = tree.addFile(safe.path);
  if (problem === null) wanted.push({ entry, path: safe.path });
  return problem;
}

/** Files operating systems leave behind. Nobody misses them. */
function isJunk(name: string): boolean {
  const parts = name.split(/[\\/]+/);
  return parts.includes('__MACOSX') || /^(\.DS_Store|Thumbs\.db)$/i.test(parts.at(-1)!);
}

/* ------------------------------------------------- Table of contents ------ */

/**
 * The table of contents sits at the end, followed by a record that says where it
 * starts. Anything may come before the archive or after it, so the record is
 * searched from the back, and only accepted if it really leads to a table.
 */
function findDirectory(bytes: Uint8Array, view: DataView): Directory {
  let split = false;
  for (let at = bytes.length - 22; at >= 0; at--) {
    if (bytes[at] !== 0x50 || view.getUint32(at, true) !== DIRECTORY_END) continue;
    const disk = view.getUint16(at + 4, true);
    if (disk !== 0 && disk !== 0xffff) {
      // Or the same four bytes in a comment, so the search goes on.
      split = true;
      continue;
    }
    const directory = readDirectoryEnd(view, at);
    if (directory) return directory;
  }
  if (split) {
    throw new ArchiveError('corrupt', 'This is one part of a ZIP file that was split into several. Put the parts together first.');
  }
  throw isZipStart(view) ? new ArchiveError('corrupt', DAMAGED) : new ArchiveError('not-a-zip', explainOtherFile(bytes));
}

function readDirectoryEnd(view: DataView, at: number): Directory | null {
  let size = view.getUint32(at + 12, true);
  let offset = view.getUint32(at + 16, true);
  let end = at;
  const locator = at - 20;
  if (locator >= 56 && view.getUint32(locator, true) === ZIP64_LOCATOR) {
    // Its own offset is off when something precedes the archive. Then the record is right in front.
    const record = [readUint64(view, locator + 8), locator - 56].find(
      (position) => position <= locator - 56 && view.getUint32(position, true) === ZIP64_END,
    );
    if (record !== undefined) {
      size = readUint64(view, record + 40);
      offset = readUint64(view, record + 48);
      end = record;
    }
  }
  const start = end - size;
  const isTable = (position: number): boolean =>
    position >= 0 && position + 4 <= end && view.getUint32(position, true) === CENTRAL_HEADER;
  if (size === 0 && offset <= end) return { start: end, end, shift: 0 };
  if (isTable(start) && start >= offset) return { start, end, shift: start - offset };
  return isTable(offset) ? { start: offset, end, shift: 0 } : null;
}

function* readDirectory(bytes: Uint8Array, view: DataView, { start, end, shift }: Directory): Generator<Entry> {
  for (let at = start; at < end; ) {
    if (at + 4 <= end && view.getUint32(at, true) === DIRECTORY_SIGNATURE) return;
    if (at + 46 > end || view.getUint32(at, true) !== CENTRAL_HEADER) throw new ArchiveError('corrupt', DAMAGED);
    const nameEnd = at + 46 + view.getUint16(at + 28, true);
    const extraEnd = nameEnd + view.getUint16(at + 30, true);
    const next = extraEnd + view.getUint16(at + 32, true);
    if (next > end) throw new ArchiveError('corrupt', DAMAGED);

    const extra = bytes.subarray(nameEnd, extraEnd);
    const large = readLargeSizes(view, at, extra);
    yield {
      name: decodeName(bytes.subarray(at + 46, nameEnd), extra),
      flags: view.getUint16(at + 8, true),
      method: view.getUint16(at + 10, true),
      crc: view.getUint32(at + 16, true),
      packedSize: large.packedSize,
      at: large.offset + shift,
      attributes: view.getUint32(at + 38, true),
    };
    at = next;
  }
}

/** ZIP64 moves numbers that don't fit into an extra field, in a fixed order. */
function readLargeSizes(view: DataView, at: number, extra: Uint8Array): { packedSize: number; offset: number } {
  const size = view.getUint32(at + 24, true);
  let packedSize = view.getUint32(at + 20, true);
  let offset = view.getUint32(at + 42, true);
  const field = findExtra(extra, 1);
  if (field) {
    const large = new DataView(field.buffer, field.byteOffset, field.byteLength);
    let position = size === UINT32_MAX ? 8 : 0;
    const next = (): number => {
      if (position + 8 > large.byteLength) throw new ArchiveError('corrupt', DAMAGED);
      return readUint64(large, (position += 8) - 8);
    };
    if (packedSize === UINT32_MAX) packedSize = next();
    if (offset === UINT32_MAX) offset = next();
  }
  return { packedSize, offset };
}

function readUint64(view: DataView, at: number): number {
  return Number(view.getBigUint64(at, true));
}

/* ---------------------------------------------------------- Contents ------ */

function extract(bytes: Uint8Array, view: DataView, wanted: { entry: Entry; path: string }[], limits: ArchiveLimits): FileEntry[] {
  let total = 0;
  return wanted.map(({ entry, path }) => {
    let size = 0;
    /** Called before anything is kept, with what the data really turned out to be. */
    const count = (amount: number): void => {
      size += amount;
      total += amount;
      if (size > limits.maxFileBytes) {
        throw new ArchiveError('too-large', `${path.slice(1, 200)} is larger than ${inMegabytes(limits.maxFileBytes)} when it is unpacked.`);
      }
      if (total > limits.maxTotalBytes) {
        throw new ArchiveError('too-large', `The files in this ZIP file take more than ${inMegabytes(limits.maxTotalBytes)} when they are unpacked.`);
      }
    };
    const data = locate(bytes, view, entry);
    let content: Uint8Array;
    if (entry.method === STORED) {
      count(data.length);
      content = data.slice();
    } else {
      content = inflate(data, count);
    }
    if (crc32(content) !== entry.crc) throw new ArchiveError('corrupt', DAMAGED);
    return { path, content: toStoredContent(content) };
  });
}

function locate(bytes: Uint8Array, view: DataView, { at, packedSize }: Entry): Uint8Array {
  if (at < 0 || at + 30 > bytes.length || view.getUint32(at, true) !== LOCAL_HEADER) throw new ArchiveError('corrupt', DAMAGED);
  const start = at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
  if (start + packedSize > bytes.length) throw new ArchiveError('corrupt', DAMAGED);
  return bytes.subarray(start, start + packedSize);
}

/** In small steps: a few kilobytes can turn into gigabytes, and `count` has to notice in time. */
function inflate(data: Uint8Array, count: (amount: number) => void): Uint8Array {
  const chunks: Uint8Array[] = [];
  const stream = new Inflate((chunk) => {
    count(chunk.length);
    chunks.push(chunk);
  });
  try {
    for (let at = 0; at === 0 || at < data.length; at += INFLATE_STEP) {
      stream.push(data.subarray(at, at + INFLATE_STEP), at + INFLATE_STEP >= data.length);
    }
  } catch (error) {
    throw error instanceof ArchiveError ? error : new ArchiveError('corrupt', DAMAGED);
  }
  return join(chunks);
}

export function join(chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const all = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.length;
  }
  return all;
}

/* ------------------------------------------------------------ Result ------ */

/** Most archives hold one folder with everything in it. The project doesn't need it twice. */
function withoutRoot(files: FileEntry[], dirs: string[]): Pick<ArchiveImport, 'snapshot' | 'rootFolder'> {
  const name = (files[0]?.path ?? dirs[0]!).split('/')[1]!;
  const root = `/${name}`;
  const inside = files.every(({ path }) => path.startsWith(`${root}/`)) && dirs.every((dir) => isWithin(dir, root));
  // A single empty folder is content, not a wrapper around it.
  if (!inside || (files.length === 0 && dirs.length === 1)) return { snapshot: { files, dirs }, rootFolder: null };
  return {
    snapshot: {
      files: files.map((file) => ({ ...file, path: file.path.slice(root.length) })),
      dirs: dirs.filter((dir) => dir !== root).map((dir) => dir.slice(root.length)),
    },
    rootFolder: name,
  };
}

/* ----------------------------------------------------- Something else ----- */

function isZipStart(view: DataView): boolean {
  return view.byteLength >= 4 && view.getUint32(0, true) === LOCAL_HEADER;
}

const OTHER_ARCHIVES: [string, number[], number?][] = [
  ['RAR', [0x52, 0x61, 0x72, 0x21]],
  ['7-Zip', [0x37, 0x7a, 0xbc, 0xaf]],
  ['gzip', [0x1f, 0x8b]],
  ['xz', [0xfd, 0x37, 0x7a, 0x58]],
  ['bzip2', [0x42, 0x5a, 0x68]],
  ['Zstandard', [0x28, 0xb5, 0x2f, 0xfd]],
  ['tar', [0x75, 0x73, 0x74, 0x61, 0x72], 257],
];

function explainOtherFile(bytes: Uint8Array): string {
  if (bytes.length === 0) return 'This file is empty.';
  const other = OTHER_ARCHIVES.find(([, magic, at = 0]) => magic.every((byte, index) => bytes[at + index] === byte));
  return other
    ? `This is a ${other[0]} archive, and DuckCode opens ZIP files only. Unpack it on your computer and open the folder instead.`
    : 'This is not a ZIP file.';
}
