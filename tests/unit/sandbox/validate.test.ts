import { describe, expect, it } from 'vitest';
import { parseHostEvent, parsePath, parseProgramMessage } from '../../../src/sandbox/validate';

const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 2, 0, 0, 0, 3, 8, 6, 0, 0, 0, 0, 0, 0, 0,
]);

describe('parseProgramMessage', () => {
  it('rebuilds what it accepts and drops the rest', () => {
    const message = { type: 'stdout', text: 'hi', extra: () => 1 };
    expect(parseProgramMessage(message)).toEqual({ type: 'stdout', text: 'hi' });
    expect(parseProgramMessage({ type: 'end', exitCode: 257 })).toEqual({ type: 'end', exitCode: 1 });
    expect(parseProgramMessage({ type: 'end', exitCode: -1 })).toEqual({ type: 'end', exitCode: 255 });
  });

  it('ignores malformed messages', () => {
    const junk: unknown[] = [
      null, undefined, 0, 'stdout', [], {}, { type: 'nope' }, { type: 'stdout' }, { type: 'stdout', text: 5 },
      { type: 'end' }, { type: 'end', exitCode: '0' }, { type: 'end', exitCode: 1.5 },
      { type: 'console', level: 'fatal', text: '', ansi: '' }, { type: 'console', level: 'log', text: 'x' },
      { type: 'request', id: -1, method: 'x' }, { type: 'request', id: 1 }, { type: 'response', id: 1, ok: 'yes' },
      { type: 'diagnostic', diagnostic: { path: '/a.py', line: 0, severity: 'error', message: '', source: '' } },
      { type: 'table', table: { columns: ['a'], rows: [[1, 2]], rowCount: 1, statement: '' } },
      { type: 'files', changes: 'all' }, { type: 'paused', pause: { reason: 'because', frames: [] } },
      { type: 'phase', phase: 'authorizing' }, { type: 'progress', label: 'x', loaded: 1, total: 1 },
    ];
    for (const value of junk) expect(parseProgramMessage(value)).toBeNull();
  });

  it('refuses paths outside the project', () => {
    for (const path of ['/../etc', '/a/../b', 'a.py', '//a', '/a//b', '/a/', '/C:/x', '/a\\b', '/a\u0000b', '/\u202egnp.exe', 5, null]) {
      expect(parsePath(path)).toBeNull();
    }
    expect(parsePath('/src/main.py')).toBe('/src/main.py');
    expect(
      parseProgramMessage({
        type: 'files',
        changes: [
          { type: 'write', path: '/ok.txt', content: 'x' },
          { type: 'write', path: '/../evil', content: 'x' },
          { type: 'write', path: '/no-content.txt' },
          { type: 'delete', path: '/' },
          { type: 'chmod', path: '/ok.txt' },
        ],
      }),
    ).toEqual({ type: 'files', changes: [{ type: 'write', path: '/ok.txt', content: 'x' }] });
  });

  it('lets only sane PNG images through', () => {
    expect(parseProgramMessage({ type: 'image', bytes: PNG, mime: 'text/html' })).toEqual({ type: 'image', mime: 'image/png', bytes: PNG });
    const huge = PNG.slice();
    huge.set([0x7f, 0xff, 0xff, 0xff], 16);
    expect(parseProgramMessage({ type: 'image', bytes: huge })).toBeNull();
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
    expect(parseProgramMessage({ type: 'image', bytes: svg })).toBeNull();
    expect(parseProgramMessage({ type: 'image', bytes: [...PNG] })).toBeNull();
  });

  it('keeps table values to what a table can hold', () => {
    const table = { statement: 'select 1', columns: ['a', 'b'], rows: [[1, { evil: true }], [{ blobBytes: 2, hex: 'ab<script>' }, 'x']], rowCount: 5, truncated: false, durationMs: -1 };
    expect(parseProgramMessage({ type: 'table', table })).toEqual({
      type: 'table',
      table: { statement: 'select 1', columns: ['a', 'b'], rows: [[1, null], [{ blobBytes: 2, hex: 'abc' }, 'x']], rowCount: 5, truncated: true, durationMs: 0 },
    });
  });
});

describe('parseHostEvent', () => {
  it('accepts the four known events only', () => {
    expect(parseHostEvent({ type: 'ready', extra: 1 })).toEqual({ type: 'ready' });
    expect(parseHostEvent({ type: 'pong', id: 3 })).toEqual({ type: 'pong', id: 3 });
    expect(parseHostEvent({ type: 'crashed', run: 1, message: { toString: () => 'x' } })).toEqual({ type: 'crashed', run: 1, message: '' });
    for (const junk of [null, 'ready', { type: 'killed' }, { type: 'pong', id: 'x' }, { type: 'eval', code: '1' }]) {
      expect(parseHostEvent(junk)).toBeNull();
    }
  });
});
