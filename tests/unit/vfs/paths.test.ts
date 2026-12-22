import { describe, expect, it } from 'vitest';
import {
  basename,
  compareNames,
  dirname,
  extname,
  isWithin,
  nameProblem,
  nextFreeName,
  resolvePath,
  sanitizeUntrustedPath,
} from '../../../src/vfs/paths';

describe('resolvePath', () => {
  it('normalises what people type', () => {
    expect(resolvePath('src//app.ts')).toBe('/src/app.ts');
    expect(resolvePath('./a/./b/', '/x')).toBe('/x/a/b');
    expect(resolvePath('/')).toBe('/');
    expect(resolvePath('')).toBe('/');
  });

  it('stops at the project root instead of climbing out', () => {
    expect(resolvePath('../../../etc/passwd', '/src')).toBe('/etc/passwd');
    expect(resolvePath('..', '/')).toBe('/');
  });

  it('refuses names that can’t be shown or stored', () => {
    expect(() => resolvePath('a\u0000b')).toThrow(/control character/);
    expect(() => resolvePath('safe\u202egnp.exe')).toThrow(/control character/);
    expect(() => resolvePath(`/${'x'.repeat(300)}`)).toThrow(/characters long/);
    expect(() => resolvePath(`/${'d/'.repeat(60)}f`)).toThrow(/levels deep/);
  });
});

describe('sanitizeUntrustedPath', () => {
  it('accepts ordinary relative paths', () => {
    expect(sanitizeUntrustedPath('src/main.py')).toEqual({ ok: true, path: '/src/main.py' });
    expect(sanitizeUntrustedPath('./docs//a b.md')).toEqual({ ok: true, path: '/docs/a b.md' });
    expect(sanitizeUntrustedPath('src\\win\\file.c')).toEqual({ ok: true, path: '/src/win/file.c' });
  });

  it.each([
    ['../secret', 'Climbs'],
    ['a/../../secret', 'Climbs'],
    ['a/b/../c', 'Climbs'],
    ['..\\..\\windows\\system32', 'Climbs'],
    ['/etc/passwd', 'Absolute'],
    ['\\\\server\\share', 'Absolute'],
    ['C:/Windows/win.ini', 'Drive'],
    ['c:evil.txt', 'Drive'],
    ['', 'Empty'],
    ['./.', 'Empty'],
    ['bad\u0007name', 'control character'],
    ['img\u202egnp.js', 'control character'],
  ])('refuses %j', (input, reason) => {
    const result = sanitizeUntrustedPath(input);
    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.reason).toContain(reason);
  });

  it('never returns a path outside the root', () => {
    const pieces = ['..', '.', 'a', '/', '\\', 'C:', '', ' ', '...', '..a'];
    for (const a of pieces) {
      for (const b of pieces) {
        for (const c of pieces) {
          const result = sanitizeUntrustedPath([a, b, c].join('/'));
          if (!result.ok) continue;
          expect(result.path.startsWith('/')).toBe(true);
          expect(result.path.split('/')).not.toContain('..');
          expect(resolvePath(result.path)).toBe(result.path);
        }
      }
    }
  });
});

describe('names', () => {
  it('explains what is wrong', () => {
    expect(nameProblem('main.py')).toBeNull();
    expect(nameProblem('.gitignore')).toBeNull();
    expect(nameProblem('  ')).toMatch(/at least one/);
    expect(nameProblem('a/b')).toMatch(/slash/);
    expect(nameProblem('..')).toMatch(/reserved/);
    expect(nameProblem('x ')).toMatch(/space/);
  });

  it('splits paths', () => {
    expect(dirname('/a/b.txt')).toBe('/a');
    expect(dirname('/b.txt')).toBe('/');
    expect(basename('/a/b.txt')).toBe('b.txt');
    expect(extname('/a/B.TS')).toBe('.ts');
    expect(extname('/.gitignore')).toBe('');
    expect(extname('/Makefile')).toBe('');
  });

  it('knows what is inside a folder', () => {
    expect(isWithin('/src/a', '/src')).toBe(true);
    expect(isWithin('/src', '/src')).toBe(true);
    expect(isWithin('/srcs/a', '/src')).toBe(false);
    expect(isWithin('/anything', '/')).toBe(true);
  });

  it('finds free names for copies', () => {
    const taken = new Set(['main.py', 'main copy.py']);
    expect(nextFreeName('main.py', (n) => taken.has(n))).toBe('main copy 2.py');
    expect(nextFreeName('other.py', (n) => taken.has(n))).toBe('other.py');
    expect(nextFreeName('main copy.py', (n) => taken.has(n))).toBe('main copy 2.py');
  });

  it('sorts numbers like people do', () => {
    expect(['f10', 'f9', 'F1'].sort(compareNames)).toEqual(['F1', 'f9', 'f10']);
  });
});
