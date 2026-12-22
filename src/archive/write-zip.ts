import { deflateSync } from 'fflate';
import type { FileSnapshot } from '../shared/types';
import { dirname } from '../vfs/paths';
import { crc32 } from './crc32';
import { CENTRAL_HEADER, DEFLATED, DIRECTORY_END, DOS_DIR, FLAG_UTF8, LOCAL_HEADER, STORED, TYPE_DIR, TYPE_FILE } from './format';
import { join } from './read-zip';

/** Written on Unix, so that the permissions below mean something. Needs version 2.0 to unpack. */
const MADE_BY = (3 << 8) | 20;
const NEEDS = 20;

const encoder = new TextEncoder();

/** Packs a project. Everything goes into `rootFolder` when there is one. */
export function pack(snapshot: FileSnapshot, rootFolder = '', now = new Date()): Uint8Array<ArrayBuffer> {
  const prefix = rootFolder === '' ? '' : `${rootFolder}/`;
  const parts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  const time = dosTime(now);
  let offset = 0;

  const add = (name: string, content: Uint8Array | null): void => {
    const path = encoder.encode(name);
    const plain = content ?? new Uint8Array(0);
    const deflated = plain.length > 0 ? deflateSync(plain) : plain;
    // Images and other archives only grow when they are packed again.
    const packed = deflated.length < plain.length ? deflated : plain;
    const common = new DataView(new ArrayBuffer(26));
    common.setUint16(0, NEEDS, true);
    common.setUint16(2, FLAG_UTF8, true);
    common.setUint16(4, packed === plain ? STORED : DEFLATED, true);
    common.setUint32(6, time, true);
    common.setUint32(10, crc32(plain), true);
    common.setUint32(14, packed.length, true);
    common.setUint32(18, plain.length, true);
    common.setUint16(22, path.length, true);
    const fields = new Uint8Array(common.buffer);

    const local = new Uint8Array(30 + path.length);
    new DataView(local.buffer).setUint32(0, LOCAL_HEADER, true);
    local.set(fields, 4);
    local.set(path, 30);

    const central = new Uint8Array(46 + path.length);
    const view = new DataView(central.buffer);
    view.setUint32(0, CENTRAL_HEADER, true);
    view.setUint16(4, MADE_BY, true);
    central.set(fields, 6);
    const mode = content === null ? TYPE_DIR | 0o755 : TYPE_FILE | 0o644;
    view.setUint32(38, ((mode << 16) | (content === null ? DOS_DIR : 0)) >>> 0, true);
    view.setUint32(42, offset, true);
    central.set(path, 46);

    parts.push(local, packed);
    directory.push(central);
    offset += local.length + packed.length;
  };

  const { files, dirs } = snapshot;
  const parents = new Set([...files.map((file) => file.path), ...dirs].map(dirname));
  if (prefix !== '' && files.length === 0 && dirs.length === 0) add(prefix, null);
  // Folders with something in them come into being through their files.
  for (const dir of dirs) if (!parents.has(dir)) add(`${prefix}${dir.slice(1)}/`, null);
  for (const { path, content } of files) {
    add(prefix + path.slice(1), typeof content === 'string' ? encoder.encode(content) : content);
  }

  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, DIRECTORY_END, true);
  end.setUint16(8, directory.length, true);
  end.setUint16(10, directory.length, true);
  end.setUint32(12, directory.reduce((sum, entry) => sum + entry.length, 0), true);
  end.setUint32(16, offset, true);
  return join([...parts, ...directory, new Uint8Array(end.buffer)]);
}

/** Local time in steps of two seconds, starting in 1980. */
function dosTime(date: Date): number {
  const year = Math.min(Math.max(date.getFullYear(), 1980), 2107) - 1980;
  const day = (year << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  return ((day << 16) | time) >>> 0;
}
