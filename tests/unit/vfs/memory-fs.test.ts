import { describe, expect, it } from 'vitest';
import { MemoryFs, toStoredContent, utf8Length } from '../../../src/vfs/memory-fs';
import { FS_LIMITS, FsError, type FsEvent } from '../../../src/vfs/types';

const bytes = (...values: number[]): Uint8Array => Uint8Array.from(values);

function project(files: Record<string, string> = {}): MemoryFs {
  const fs = new MemoryFs('test');
  for (const [path, content] of Object.entries(files)) fs.writeFile(path, content);
  return fs;
}

function code(work: () => void): string {
  try {
    work();
  } catch (error) {
    if (error instanceof FsError) return error.code;
    throw error;
  }
  return 'no error';
}

describe('MemoryFs', () => {
  it('creates files with their folders and lists them naturally', () => {
    const fs = project({ '/src/b10.ts': '', '/src/b9.ts': '', '/src/lib/x.ts': '', '/README.md': 'hi' });
    expect(fs.list('/').map((s) => s.path)).toEqual(['/src', '/README.md']);
    expect(fs.list('/src').map((s) => s.name)).toEqual(['lib', 'b9.ts', 'b10.ts']);
    expect(fs.walk().map((s) => s.path)).toEqual([
      '/src', '/src/lib', '/src/lib/x.ts', '/src/b9.ts', '/src/b10.ts', '/README.md',
    ]);
    expect(fs.fileCount).toBe(6);
  });

  it('keeps text as text and binary as bytes', () => {
    const fs = project();
    fs.writeFile('/a.txt', new TextEncoder().encode('naïve 🦆'));
    fs.writeFile('/b.bin', bytes(0xff, 0xfe, 0, 1));
    expect(fs.read('/a.txt')).toBe('naïve 🦆');
    expect(fs.stat('/a.txt')).toMatchObject({ binary: false, size: 11 });
    expect(fs.stat('/b.bin')).toMatchObject({ binary: true, size: 4 });
    expect([...fs.readBytes('/b.bin')]).toEqual([0xff, 0xfe, 0, 1]);
  });

  it('round-trips a byte order mark and measures UTF-8 correctly', () => {
    const withBom = bytes(0xef, 0xbb, 0xbf, 0x61);
    expect(new TextEncoder().encode(toStoredContent(withBom) as string)).toEqual(withBom);
    for (const text of ['', 'abc', 'é', '€', '🦆', 'a🦆é€', '\ud800']) {
      expect(utf8Length(text)).toBe(new TextEncoder().encode(text).length);
    }
  });

  it('moves folders with everything in them', () => {
    const fs = project({ '/a/x.txt': '1', '/a/b/y.txt': '2' });
    fs.move('/a', '/c/d');
    expect(fs.exists('/a')).toBe(false);
    expect(fs.readText('/c/d/b/y.txt')).toBe('2');
    expect(code(() => fs.move('/c', '/c/d/e'))).toBe('EINVAL');
  });

  it('refuses to overwrite unless asked', () => {
    const fs = project({ '/a.txt': 'a', '/b.txt': 'b' });
    expect(code(() => fs.move('/a.txt', '/b.txt'))).toBe('EEXIST');
    expect(fs.readText('/b.txt')).toBe('b');
    fs.move('/a.txt', '/b.txt', { overwrite: true });
    expect(fs.readText('/b.txt')).toBe('a');
    expect(fs.exists('/a.txt')).toBe(false);
  });

  it('copies independently of the source', () => {
    const fs = project({ '/a/x.txt': 'one' });
    fs.copy('/a', '/b');
    fs.writeFile('/a/x.txt', 'two');
    expect(fs.readText('/b/x.txt')).toBe('one');
  });

  it('deletes folders only on purpose', () => {
    const fs = project({ '/a/x.txt': '1' });
    expect(code(() => fs.remove('/a'))).toBe('ENOTEMPTY');
    fs.remove('/a', { recursive: true });
    expect(fs.walk()).toEqual([]);
    expect(fs.totalBytes).toBe(0);
    expect(code(() => fs.remove('/', { recursive: true }))).toBe('EINVAL');
  });

  it('keeps an exact size total through every operation', () => {
    const fs = project({ '/a/x.txt': '12345', '/b.txt': '12' });
    fs.writeFile('/b.txt', '1234567');
    fs.copy('/a', '/c');
    fs.move('/c', '/d');
    fs.remove('/a', { recursive: true });
    const real = fs.walk().reduce((sum, stat) => sum + stat.size, 0);
    expect(fs.totalBytes).toBe(real);
    expect(real).toBe(12);
  });

  it('reports typical mistakes with clear codes', () => {
    const fs = project({ '/a.txt': 'x' });
    expect(code(() => fs.readText('/nope'))).toBe('ENOENT');
    expect(code(() => fs.writeFile('/a.txt/b', 'x'))).toBe('ENOTDIR');
    expect(code(() => fs.list('/a.txt'))).toBe('ENOTDIR');
    expect(code(() => fs.mkdir('/a.txt'))).toBe('EEXIST');
    expect(code(() => fs.mkdir('/x/y'))).toBe('ENOENT');
    expect(code(() => fs.writeFile('/', 'x'))).toBe('EISDIR');
  });

  it('enforces the file size limit', () => {
    const fs = project();
    const huge = new Uint8Array(FS_LIMITS.maxFileBytes + 1);
    expect(code(() => fs.writeFile('/huge.bin', huge))).toBe('EFBIG');
    expect(fs.exists('/huge.bin')).toBe(false);
  });

  it('announces a batch once and never while it is incomplete', () => {
    const fs = project();
    const seen: FsEvent[][] = [];
    fs.subscribe((events) => {
      expect(fs.exists('/two.txt')).toBe(true);
      seen.push(events);
    });
    fs.batch(() => {
      fs.writeFile('/one.txt', '1');
      fs.writeFile('/two.txt', '2');
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.map((e) => e.path)).toEqual(['/one.txt', '/two.txt']);
  });

  it('validates what a program sends back', () => {
    const fs = project({ '/keep.txt': 'k' });
    const report = fs.applyChanges([
      { type: 'write', path: '/out/result.txt', content: 'ok' },
      { type: 'write', path: '/bad\u0000name', content: 'x' },
      { type: 'delete', path: '/' },
      { type: 'delete', path: '/not-there' },
      { type: 'mkdir', path: '/empty' },
    ]);
    expect(report.written).toBe(1);
    expect(report.rejected).toHaveLength(2);
    expect(fs.readText('/out/result.txt')).toBe('ok');
    expect(fs.exists('/keep.txt')).toBe(true);
    expect(fs.stat('/empty')?.kind).toBe('dir');
  });
});
