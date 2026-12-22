import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('virtual:runtime-assets', () => ({ default: { 'pyodide-lock.json': { url: 'x', bytes: 1, sha256: '' } } }));
vi.stubGlobal('document', { baseURI: 'http://localhost/' });
const { withDependencies } = await import('../../../src/runtime/engines/python-packages');
const { canonicalName } = await import('../../../src/runtime/python-names');

interface Lock {
  info: Record<string, string>;
  packages: Record<string, { name: string; version: string; depends: string[]; imports: string[]; sha256: string; file_name: string }>;
}
const read = (path: string): Lock => JSON.parse(readFileSync(path, 'utf8')) as Lock;
const pinned = read('build/pyodide-packages.json');
const index = new Map(Object.values(pinned.packages).map((entry) => [canonicalName(entry.name), entry]));

describe('the pinned package list', () => {
  it('belongs to the installed version of Pyodide', () => {
    const original = read('node_modules/pyodide/pyodide-lock.json');
    const summary = ({ info, packages }: Lock) => ({
      info,
      packages: Object.entries(packages).map(([id, { version, depends, imports }]) => ({ id, version, depends, imports })),
    });
    expect(summary(pinned)).toEqual(summary(original));
  });

  it('has a hash and a plain file name for every package', () => {
    for (const { sha256, file_name } of index.values()) {
      expect(sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(file_name).toMatch(/^[A-Za-z0-9_.+-]+\.(whl|zip)$/);
    }
  });
});

describe('withDependencies', () => {
  it('collects everything a package needs, once', () => {
    const names = withDependencies(['matplotlib', 'numpy'], index).map(({ name }) => canonicalName(name));
    expect(names).toContain('numpy');
    expect(names).toContain('python-dateutil');
    expect(names).toContain('six');
    expect(new Set(names).size).toBe(names.length);
  });

  it('accepts other spellings and refuses unknown names', () => {
    expect(withDependencies(['Scikit_Learn'], index)[0]!.version).toBe(index.get('scikit-learn')!.version);
    expect(() => withDependencies(['../../evil'], index)).toThrow('is not in the Pyodide package collection');
    expect(() => withDependencies(['__proto__'], index)).toThrow('is not in the Pyodide package collection');
  });
});
