import { deflateSync, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { crc32 } from '../../../src/archive/crc32';
import { unpack } from '../../../src/archive/read-zip';
import { ArchiveError, type ArchiveImport, type ArchiveLimits } from '../../../src/archive/types';
import { pack } from '../../../src/archive/write-zip';
import type { FileSnapshot } from '../../../src/shared/types';
import { bytesOf, makeZip, utf8, type TestEntry } from './make-zip';

const contents = ({ snapshot }: ArchiveImport): Record<string, unknown> =>
  Object.fromEntries(snapshot.files.map(({ path, content }) => [path, typeof content === 'string' ? content : [...content]]));

function refusal(bytes: Uint8Array, limits?: Partial<ArchiveLimits>): { code: string; message: string } {
  try {
    unpack(bytes, limits);
  } catch (error) {
    if (error instanceof ArchiveError) return { code: error.code, message: error.message };
    throw error;
  }
  return { code: 'accepted', message: '' };
}

const file = (name: string, data = 'x', more: Partial<TestEntry> = {}): TestEntry => ({ name, data, ...more });

describe('unpack', () => {
  it('reads text as text, bytes as bytes, and lists every folder', () => {
    const result = unpack(
      makeZip([file('a.txt', 'naïve 🦆'), { name: 'img/x.png', data: bytesOf([0, 255, 1]), method: 0 }, { name: 'empty/', method: 0 }, file('deep/er/b.py', '')]),
    );
    expect(contents(result)).toEqual({ '/a.txt': 'naïve 🦆', '/img/x.png': [0, 255, 1], '/deep/er/b.py': '' });
    expect(result.snapshot.dirs).toEqual(['/deep', '/deep/er', '/empty', '/img']);
    expect(result).toMatchObject({ rootFolder: null, skipped: [] });
  });

  it('strips a folder that holds everything', () => {
    const result = unpack(makeZip([{ name: 'app/', method: 0 }, file('app/main.py', '1'), { name: 'app/empty/', method: 0 }]));
    expect(result.rootFolder).toBe('app');
    expect(result.snapshot).toEqual({ files: [{ path: '/main.py', content: '1' }], dirs: ['/empty'] });
    expect(unpack(makeZip([file('app/a'), file('b')])).rootFolder).toBeNull();
    expect(unpack(makeZip([file('app/a'), { name: 'other/', method: 0 }])).rootFolder).toBeNull();
    // Without its folder an archive like this would have nothing in it.
    expect(unpack(makeZip([{ name: 'only/', method: 0 }])).snapshot.dirs).toEqual(['/only']);
  });

  it('leaves out names that lead elsewhere and says why', () => {
    const result = unpack(
      makeZip([
        file('ok.txt'), file('../up.txt'), file('a/../../up.txt'), file('..\\up.txt'), file('/etc/passwd'), file('\\\\server\\share'),
        file('C:\\Windows\\x.dll'), file('c:evil'), file('nul\0.txt'), file('new\nline'), file('gpj.\u202eexe'), file('zero\ufeff.js'), file(' space /x'),
      ]),
    );
    expect(contents(result)).toEqual({ '/ok.txt': 'x' });
    expect(result.skipped.map(({ name, reason }) => [name, reason])).toEqual([
      ['../up.txt', 'Climbs out of the project.'],
      ['a/../../up.txt', 'Climbs out of the project.'],
      ['..\\up.txt', 'Climbs out of the project.'],
      ['/etc/passwd', 'Absolute path.'],
      ['\\\\server\\share', 'Absolute path.'],
      ['C:\\Windows\\x.dll', 'Drive letter.'],
      ['c:evil', 'Drive letter.'],
      ['nul\0.txt', 'A name in the path contains an invisible control character.'],
      ['new\nline', 'A name in the path contains an invisible control character.'],
      ['gpj.\u202eexe', 'A name in the path contains an invisible control character.'],
      ['zero\ufeff.js', 'A name in the path contains an invisible control character.'],
      [' space /x', 'A name in the path can’t start or end with a space.'],
    ]);
  });

  it('leaves out links and devices', () => {
    const result = unpack(
      makeZip([file('real.txt', 'x', { mode: 0o100644 }), file('link', '/etc/passwd', { mode: 0o120777 }), file('pipe', '', { mode: 0o010644 }), { name: 'dir', method: 0, mode: 0o040755 }]),
    );
    expect(contents(result)).toEqual({ '/real.txt': 'x' });
    expect(result.snapshot.dirs).toEqual(['/dir']);
    expect(result.skipped).toEqual([
      { name: 'link', reason: 'Symbolic links are left out.' },
      { name: 'pipe', reason: 'Not a regular file.' },
    ]);
  });

  it('keeps the first of several entries with the same path', () => {
    const result = unpack(
      makeZip([
        file('a/b.txt', 'first'), file('a//b.txt', '2'), file('./a/./b.txt', '3'), file('a\\b.txt', '4'), file('caf\u00e9', 'composed'), file('cafe\u0301', 'decomposed'),
        file('a', 'a folder already'), file('a/b.txt/c', 'below a file'), file('A/b.txt', 'other case'),
      ]),
    );
    expect(contents(result)).toEqual({ '/a/b.txt': 'first', '/caf\u00e9': 'composed', '/A/b.txt': 'other case' });
    expect(result.skipped.map(({ reason }) => reason)).toEqual([
      ...Array<string>(4).fill('Another file has the same path.'),
      'A folder has the same path.',
      'A file has the same path as its folder.',
    ]);
  });

  it('drops what operating systems leave behind without a word', () => {
    const result = unpack(
      makeZip([file('p/main.py'), file('__MACOSX/p/._main.py'), file('p/.DS_Store'), file('p/img/Thumbs.db'), { name: '__MACOSX/', method: 0 }]),
    );
    expect(contents(result)).toEqual({ '/main.py': 'x' });
    expect(result).toMatchObject({ rootFolder: 'p', skipped: [] });
    expect(result.snapshot.dirs).toEqual([]);
  });

  it('understands the encodings names come in', () => {
    const unicodeName = utf8('日本.txt');
    const raw = bytesOf([0x3f, 0x3f]);
    const crc = crc32(raw);
    const field = bytesOf([1, crc & 255, (crc >>> 8) & 255, (crc >>> 16) & 255, crc >>> 24], unicodeName);
    const result = unpack(
      makeZip([
        { name: utf8('ünï.txt'), data: 'flag', flags: 1 << 11 },
        { name: utf8('größe.txt'), data: 'no flag' },
        { name: bytesOf([0x81, 0x62, 0x65, 0x72, 0x2e, 0x74, 0x78, 0x74]), data: 'cp437' },
        { name: raw, data: 'extra field', extra: bytesOf([0x75, 0x70, field.length, 0], field) },
      ]),
    );
    expect(contents(result)).toEqual({ '/ünï.txt': 'flag', '/größe.txt': 'no flag', '/über.txt': 'cp437', '/日本.txt': 'extra field' });
  });

  it('reads folders written by Windows', () => {
    const result = unpack(makeZip([{ name: 'src\\', method: 0 }, file('src\\app\\main.js', 'x'), { name: 'src\\docs', method: 0, attributes: 0x10 }]));
    expect(contents(result)).toEqual({ '/app/main.js': 'x' });
    expect(result.rootFolder).toBe('src');
    expect(result.snapshot.dirs).toEqual(['/app', '/docs']);
  });

  it('finds the archive between other data', () => {
    const entries = [file('a/one.txt', 'one'), file('b.txt', 'two', { descriptor: true })];
    const expected = { '/a/one.txt': 'one', '/b.txt': 'two' };
    expect(contents(unpack(makeZip(entries, { before: utf8('#!/bin/sh\necho PK\x05\x06 self-extracting\n') })))).toEqual(expected);
    expect(contents(unpack(makeZip(entries, { after: utf8('garbage '.repeat(20_000)) })))).toEqual(expected);
    expect(contents(unpack(makeZip(entries, { comment: 'made by hand, not PK\x05\x06 the end of it 1234567890' })))).toEqual(expected);
  });

  it('reads ZIP64 archives', () => {
    const entries = [file('a.txt', 'one', { zip64: true }), file('b/c.txt', 'two', { zip64: true })];
    const expected = { '/a.txt': 'one', '/b/c.txt': 'two' };
    expect(contents(unpack(makeZip(entries, { zip64: true })))).toEqual(expected);
    expect(contents(unpack(makeZip(entries, { zip64: true, before: utf8('in front') })))).toEqual(expected);
  });

  it('believes the table of contents, not the copy in front of the data', () => {
    const result = unpack(makeZip([file('safe.txt', 'x', { localName: '../../evil.txt' })]));
    expect(contents(result)).toEqual({ '/safe.txt': 'x' });
  });

  it('stops a zip bomb while it unfolds', () => {
    const zeros = new Uint8Array(20 * 1024 * 1024);
    const packed = deflateSync(zeros, { level: 9 });
    expect(packed.length).toBeLessThan(30_000);
    // The headers claim that everything is small.
    const lie: TestEntry = { name: 'bomb', packed, size: 5 };
    expect(refusal(makeZip([lie]), { maxFileBytes: 1024 * 1024 })).toEqual({
      code: 'too-large', message: 'bomb is larger than 1 MB when it is unpacked.',
    });
    // Many entries that share the same data, each of them within the limit for one file.
    const crc = crc32(zeros);
    const overlapping = Array.from({ length: 50 }, (_, index) => ({ ...lie, crc, name: `f${index}`, ...(index > 0 && { sameDataAs: 0 }) }));
    expect(refusal(makeZip(overlapping), { maxTotalBytes: 50 * 1024 * 1024 })).toEqual({
      code: 'too-large', message: 'The files in this ZIP file take more than 50 MB when they are unpacked.',
    });
  });

  it('never needs the sizes in the headers', () => {
    expect(contents(unpack(makeZip([file('big.txt', 'small', { size: 4_000_000_000 })])))).toEqual({ '/big.txt': 'small' });
    expect(refusal(makeZip([file('x', 'data', { packedSize: 4_000_000_000 })])).code).toBe('corrupt');
    expect(refusal(makeZip([file('x', 'data', { packedSize: 2 })])).code).toBe('corrupt');
  });

  it('refuses archives that are too big or hold too much', () => {
    expect(refusal(makeZip([file('a')]), { maxArchiveBytes: 50 })).toMatchObject({ code: 'too-large' });
    expect(refusal(makeZip([file('a'), file('b'), file('c')]), { maxEntries: 2 })).toEqual({
      code: 'too-many-files', message: 'This ZIP file holds more than 2 files. Pack it again without folders such as node_modules.',
    });
    expect(refusal(makeZip([file('a'), file('b'), file('__MACOSX/a'), file('.DS_Store')]), { maxEntries: 2 }).code).toBe('accepted');
  });

  it('refuses protected archives', () => {
    expect(refusal(makeZip([file('a', 'x', { flags: 1 })]))).toMatchObject({ code: 'encrypted' });
    expect(refusal(makeZip([file('a', 'x', { method: 99 })])).message).toContain('password');
  });

  it('refuses damaged archives', () => {
    const good = makeZip([file('a.txt', 'some text that is long enough to be packed '.repeat(9)), file('b.txt', 'b')]);
    expect(refusal(good).code).toBe('accepted');
    expect(refusal(good.slice(0, -40))).toMatchObject({ code: 'corrupt' });
    expect(refusal(makeZip([file('a', 'x', { crc: 1 })]))).toMatchObject({ code: 'corrupt' });
    expect(refusal(makeZip([{ name: 'a', data: 'x', packed: bytesOf([255, 255, 255, 255]) }]))).toMatchObject({ code: 'corrupt' });
    expect(refusal(makeZip([file('a')], { disk: 3 })).message).toContain('split');
    // A flipped bit anywhere is either noticed or harmless. It never escapes as another kind of error.
    for (let at = 0; at < good.length; at++) {
      const broken = good.slice();
      broken[at]! ^= 0x10;
      expect(['accepted', 'corrupt', 'encrypted', 'empty', 'not-a-zip', 'too-large']).toContain(refusal(broken).code);
    }
  });

  it('says what a file is when it is no ZIP', () => {
    expect(refusal(utf8('hello'))).toEqual({ code: 'not-a-zip', message: 'This is not a ZIP file.' });
    expect(refusal(new Uint8Array(0))).toEqual({ code: 'not-a-zip', message: 'This file is empty.' });
    expect(refusal(bytesOf([0x1f, 0x8b, 8, 0]))).toMatchObject({ code: 'not-a-zip', message: expect.stringContaining('gzip') as unknown });
    expect(refusal(makeZip([]))).toEqual({ code: 'empty', message: 'This ZIP file is empty.' });
    expect(refusal(makeZip([file('../x')]))).toEqual({
      code: 'empty', message: 'Nothing in this ZIP file can be used. ../x: Climbs out of the project.',
    });
  });

  it('leaves out files packed in an unknown way', () => {
    const result = unpack(makeZip([file('a'), file('b', 'x', { method: 14 }), file('c', 'x', { method: 77 })]));
    expect(result.skipped.map(({ reason }) => reason)).toEqual([
      'Packed in a way DuckCode can’t read (LZMA).',
      'Packed in a way DuckCode can’t read (method 77).',
    ]);
  });

  it('reads what another program writes', () => {
    const zipped = zipSync({ proj: { 'a.txt': utf8('alpha'), sub: { 'b.bin': bytesOf([0, 1]) }, none: {} } });
    const result = unpack(zipped);
    expect(contents(result)).toEqual({ '/a.txt': 'alpha', '/sub/b.bin': [0, 1] });
    expect(result.snapshot.dirs).toEqual(['/none', '/sub']);
  });
});

describe('pack', () => {
  const snapshot: FileSnapshot = {
    files: [
      { path: '/__proto__', content: 'just a name' },
      { path: '/data/raw.bin', content: Uint8Array.from({ length: 5000 }, (_, i) => (i * 7919) & 255) },
      { path: '/leer.txt', content: '' },
      { path: '/src/größe 🦆.py', content: '\ufeffprint("ä")\r\n'.repeat(200) },
    ],
    dirs: ['/data', '/empty', '/empty/inner', '/src'],
  };

  it('round-trips a project exactly', () => {
    const packed = pack(snapshot, 'mein projekt');
    const { snapshot: back, rootFolder, skipped } = unpack(packed);
    expect(back).toEqual(snapshot);
    expect(rootFolder).toBe('mein projekt');
    expect(skipped).toEqual([]);
    expect(unpack(pack(snapshot)).snapshot).toEqual(snapshot);
  });

  it('writes archives other programs can read', () => {
    const read = unzipSync(pack(snapshot, 'p'));
    expect(Object.keys(read).sort()).toEqual(['p/__proto__', 'p/data/raw.bin', 'p/empty/inner/', 'p/leer.txt', 'p/src/größe 🦆.py']);
    expect(read['p/data/raw.bin']).toEqual(snapshot.files[1]!.content);
  });

  it('stores data that can’t be packed any smaller', () => {
    const noise = crypto.getRandomValues(new Uint8Array(4000));
    expect(pack({ files: [{ path: '/n', content: noise }], dirs: [] }).length).toBeLessThan(4000 + 150);
  });

  it('packs an empty project', () => {
    expect(unpack(pack({ files: [], dirs: [] }, 'p')).snapshot).toEqual({ files: [], dirs: ['/p'] });
  });
});
