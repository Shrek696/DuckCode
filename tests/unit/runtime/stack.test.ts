import { describe, expect, it } from 'vitest';
import { errorHeader, parseStack, StackMapper } from '../../../src/sandbox/workers/javascript/stack';

const URL = 'blob:null/0b9e';

describe('parseStack', () => {
  it('reads Chromium stacks', () => {
    const stack = [
      'TypeError: at (fake:1:1) in the message',
      `    at boom (${URL}:10:9)`,
      `    at async Promise.all (index 0)`,
      `    at async Object.<anonymous> (${URL}:8:42)`,
      `    at new Shape (${URL}:3:1)`,
      `    at ${URL}:1:2`,
      '    at Array.map (<anonymous>)',
    ].join('\n');
    expect(parseStack(stack)).toEqual([
      { name: 'boom', url: URL, line: 10, column: 9 },
      { name: '', url: URL, line: 8, column: 42 },
      { name: 'new Shape', url: URL, line: 3, column: 1 },
      { name: '', url: URL, line: 1, column: 2 },
    ]);
  });

  it('reads Firefox stacks', () => {
    const stack = `boom@${URL}:10:9\nouter/inner<@${URL}:4:2\nsetTimeout handler*@${URL}:8:3\nasync*run@${URL}:2:1\n@${URL}:1:1\n`;
    expect(parseStack(stack).map(({ name, line }) => [name, line])).toEqual([
      ['boom', 10], ['outer/inner', 4], ['', 8], ['run', 2], ['', 1],
    ]);
  });

  it('reads Safari stacks', () => {
    const stack = `boom@${URL}:10:13\nmodule code@${URL}:8:42\n[native code]\nasyncFunctionResume@[native code]`;
    expect(parseStack(stack)).toEqual([
      { name: 'boom', url: URL, line: 10, column: 13 },
      { name: '', url: URL, line: 8, column: 42 },
    ]);
  });

  it('ignores garbage', () => {
    expect(parseStack('')).toEqual([]);
    expect(parseStack('no\nframes @ all\n:1:2')).toEqual([]);
  });
});

describe('StackMapper', () => {
  // Line 1 of the bundle is line 5, column 3 of /src/app.ts.
  const map = JSON.stringify({ version: 3, sources: ['project:/src/app.ts'], names: [], mappings: 'AAIE' });
  const mapper = new StackMapper(URL, map);

  it('maps bundle positions to project files and drops foreign frames', () => {
    const error = new RangeError('too far');
    error.stack = `RangeError: too far\n    at run (${URL}:1:1)\n    at kernel (blob:null/other:1:1)`;
    expect(mapper.render(error)).toBe('RangeError: too far\n    at run (/src/app.ts:5:3)');
    expect(mapper.frames(undefined)).toEqual([]);
  });

  it('maps positions inside printed text', () => {
    expect(mapper.replaceIn(`see ${URL}:1:1 and other:1:1`)).toBe('see /src/app.ts:5:3 and other:1:1');
    expect(mapper.replaceIn('nothing here')).toBe('nothing here');
  });
});

describe('errorHeader', () => {
  it('prefers the class name when a subclass has no name of its own', () => {
    class NotFound extends Error {}
    expect(errorHeader(new NotFound('page'))).toBe('NotFound: page');
    expect(errorHeader(new Error(''))).toBe('Error');
    expect(errorHeader(new SyntaxError('x'))).toBe('SyntaxError: x');
  });

  it('survives an error whose message throws', () => {
    const error = new Error('x');
    Object.defineProperty(error, 'message', { get() { throw new Error('no'); } });
    expect(errorHeader(error)).toBe('Error');
  });
});
