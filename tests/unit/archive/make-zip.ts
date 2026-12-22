import { deflateSync } from 'fflate';
import { crc32 } from '../../../src/archive/crc32';

/** Builds ZIP files by hand, so that every field can lie. */

export interface TestEntry {
  name: string | Uint8Array;
  data?: string | Uint8Array;
  /** Already packed data. Overrides `data` for what is written, not for the checksum. */
  packed?: Uint8Array;
  method?: number;
  flags?: number;
  crc?: number;
  /** What the headers claim. */
  size?: number;
  packedSize?: number;
  /** Unix mode, such as 0o120777 for a link. */
  mode?: number;
  attributes?: number;
  extra?: Uint8Array;
  /** The name in front of the data, when it should differ from the table of contents. */
  localName?: string;
  /** Sizes and checksum follow the data instead of being in front of it. */
  descriptor?: boolean;
  /** Reuses the data of an earlier entry. */
  sameDataAs?: number;
  zip64?: boolean;
}

export interface ZipOptions {
  before?: Uint8Array;
  after?: Uint8Array;
  comment?: string;
  disk?: number;
  zip64?: boolean;
}

const encoder = new TextEncoder();
export const utf8 = (text: string): Uint8Array => encoder.encode(text);

export function bytesOf(...parts: (number[] | Uint8Array)[]): Uint8Array {
  return Uint8Array.from(parts.flatMap((part) => [...part]));
}

const u16 = (value: number): number[] => [value & 255, (value >>> 8) & 255];
const u32 = (value: number): number[] => [...u16(value & 0xffff), ...u16(value >>> 16)];
const u64 = (value: number): number[] => [...u32(value % 2 ** 32), ...u32(Math.floor(value / 2 ** 32))];

function concat(parts: (number[] | Uint8Array)[]): Uint8Array {
  const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

export function makeZip(entries: TestEntry[], options: ZipOptions = {}): Uint8Array {
  const body: (number[] | Uint8Array)[] = [];
  const table: (number[] | Uint8Array)[] = [];
  const offsets: number[] = [];
  let at = 0;
  const write = (...parts: (number[] | Uint8Array)[]): void => {
    for (const part of parts) {
      body.push(part);
      at += part.length;
    }
  };

  for (const entry of entries) {
    const name = typeof entry.name === 'string' ? utf8(entry.name) : entry.name;
    const data = typeof entry.data === 'string' ? utf8(entry.data) : (entry.data ?? new Uint8Array(0));
    const method = entry.method ?? 8;
    const packed = entry.packed ?? (method === 8 ? deflateSync(data) : data);
    const flags = (entry.flags ?? 0) | (entry.descriptor ? 8 : 0);
    const crc = entry.crc ?? crc32(data);
    const size = entry.size ?? data.length;
    const packedSize = entry.packedSize ?? packed.length;
    const offset = entry.sameDataAs === undefined ? at : offsets[entry.sameDataAs]!;
    offsets.push(offset);
    if (entry.sameDataAs === undefined) {
      const localName = entry.localName === undefined ? name : utf8(entry.localName);
      const inFront = entry.descriptor ? [0, 0, 0] : [crc, packedSize, size];
      write([...u32(0x04034b50), ...u16(20), ...u16(flags), ...u16(method), ...u32(0)]);
      write([...inFront.flatMap(u32), ...u16(localName.length), ...u16(0)], localName, packed);
      if (entry.descriptor) write([...u32(0x08074b50), ...u32(crc), ...u32(packedSize), ...u32(size)]);
    }
    const max = 0xffffffff;
    const extra = concat([
      entry.zip64 ? [...u16(1), ...u16(24), ...u64(size), ...u64(packedSize), ...u64(offset)] : [],
      entry.extra ?? [],
    ]);
    const attributes = entry.attributes ?? ((entry.mode ?? 0) << 16) >>> 0;
    table.push(
      [...u32(0x02014b50), ...u16((3 << 8) | 20), ...u16(20), ...u16(flags), ...u16(method), ...u32(0), ...u32(crc)],
      [...u32(entry.zip64 ? max : packedSize), ...u32(entry.zip64 ? max : size), ...u16(name.length), ...u16(extra.length)],
      [...u16(0), ...u16(0), ...u16(0), ...u32(attributes), ...u32(entry.zip64 ? max : offset)],
      name,
      extra,
    );
  }

  const tableSize = table.reduce((sum, part) => sum + part.length, 0);
  const comment = utf8(options.comment ?? '');
  const count = Math.min(entries.length, 0xffff);
  const end = options.zip64
    ? [
        [...u32(0x06064b50), ...u64(44), ...u16(45), ...u16(45), ...u32(0), ...u32(0), ...u64(count), ...u64(count), ...u64(tableSize), ...u64(at)],
        [...u32(0x07064b50), ...u32(0), ...u64(at + tableSize), ...u32(1)],
        [...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(0xffff), ...u16(0xffff), ...u32(0xffffffff), ...u32(0xffffffff), ...u16(comment.length)],
      ]
    : [[...u32(0x06054b50), ...u16(options.disk ?? 0), ...u16(0), ...u16(count), ...u16(count), ...u32(tableSize), ...u32(at), ...u16(comment.length)]];
  return concat([options.before ?? [], ...body, ...table, ...end, comment, options.after ?? []]);
}
