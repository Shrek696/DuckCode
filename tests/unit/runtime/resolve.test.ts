import { describe, expect, it } from 'vitest';
import { normalize, resolveImport } from '../../../src/runtime/bundler/resolve';

const files = new Map(
  ['/main.ts', '/lib/greet.ts', '/lib/index.js', '/view.tsx', '/data.json', '/lib/Case.js', '/old.mts', '/exact.js', '/exact.ts'].map(
    (path) => [path, ''],
  ),
);
const resolve = (specifier: string, importer = '/main.ts', network = false) =>
  resolveImport(specifier, importer, files, network);
const file = (path: string) => ({ kind: 'file', path });

describe('resolveImport', () => {
  it('finds files with and without extension', () => {
    expect(resolve('./lib/greet')).toEqual(file('/lib/greet.ts'));
    expect(resolve('./lib/greet.ts')).toEqual(file('/lib/greet.ts'));
    expect(resolve('/lib/greet')).toEqual(file('/lib/greet.ts'));
    expect(resolve('./data.json')).toEqual(file('/data.json'));
    expect(resolve('../data', '/lib/greet.ts')).toEqual(file('/data.json'));
    expect(resolve('./greet?v=1#x', '/lib/index.js')).toEqual(file('/lib/greet.ts'));
  });

  it('finds the TypeScript file behind a .js import, but prefers a real one', () => {
    expect(resolve('./lib/greet.js')).toEqual(file('/lib/greet.ts'));
    expect(resolve('./view.js')).toEqual(file('/view.tsx'));
    expect(resolve('./old.mjs')).toEqual(file('/old.mts'));
    expect(resolve('./exact.js')).toEqual(file('/exact.js'));
  });

  it('finds index files of folders', () => {
    expect(resolve('./lib')).toEqual(file('/lib/index.js'));
    expect(resolve('.', '/lib/greet.ts')).toEqual(file('/lib/index.js'));
    expect(resolve('./', '/lib/greet.ts')).toEqual(file('/lib/index.js'));
  });

  it('can’t leave the project', () => {
    expect(resolve('../../../../data.json')).toEqual(file('/data.json'));
    expect(normalize('/a/./b//../c/')).toBe('/a/c');
  });

  const message = (specifier: string, network = false): string => {
    const result = resolve(specifier, '/main.ts', network);
    return result.kind === 'error' ? result.message : `unexpected ${result.kind}`;
  };

  it('explains what is missing', () => {
    expect(message('./nope')).toBe('“./nope” was not found. There is no /nope in this project.');
    expect(message('./lib/case.js')).toContain('there is /lib/Case.js. Upper and lower case matter');
  });

  it('explains Node.js modules and npm packages in one sentence each', () => {
    expect(message('node:fs')).toMatch(/^“node:fs” is part of Node\.js, which can’t run in a browser\. Use fetch/);
    expect(message('path')).toBe('“path” is part of Node.js, which can’t run in a browser.');
    expect(message('fs/promises')).toContain('part of Node.js');
    expect(message('node:made-up')).toContain('part of Node.js');
    expect(message('lodash/map')).toContain('is an npm package');
    expect(message('@scope/pkg')).toContain('is an npm package');
    expect(message('lodash', true)).toContain('https://esm.sh/lodash');
  });

  it('allows web imports only with network access and https', () => {
    expect(message('https://esm.sh/x')).toContain('network access is off');
    expect(message('http://esm.sh/x', true)).toContain('doesn’t use https');
    expect(resolve('https://esm.sh/x', '/main.ts', true)).toEqual({ kind: 'url', url: 'https://esm.sh/x' });
  });
});
