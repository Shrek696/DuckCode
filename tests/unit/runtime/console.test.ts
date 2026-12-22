import { format as nodeFormat } from 'node:util';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ConsoleLevel } from '../../../src/runtime/types';
import { createConsole, format, formatDuration } from '../../../src/sandbox/workers/javascript/console';
import { inspect } from '../../../src/sandbox/workers/javascript/inspect';

let lines: [ConsoleLevel, string][];
let cleared: number;
let output: Console;

beforeEach(() => {
  lines = [];
  cleared = 0;
  output = createConsole({
    write: (level, { plain }) => lines.push([level, plain]),
    clear: () => cleared++,
    trace: () => '\n    at main (/a.js:1:1)',
    options: {},
  });
});

const text = (): string[] => lines.map(([, line]) => line);

describe('console', () => {
  it('formats placeholders like Node.js', () => {
    const cases: unknown[][] = [
      ['%s is %d years and %i days', 'Ada', 36.5, 12.9],
      ['%f %j', '1.5', { a: [1] }],
      ['100%', 'sure'],
      ['%% %s', 'x'],
      ['%s'],
      ['%s and more', 'one', 'two', { three: 3 }],
      ['%d', 'not a number'],
      ['%i %f', '12.9px', '1.5em'],
      ['%d %i', null, {}],
      ['%x stays', 1],
      [1, 'two', [3]],
      [],
    ];
    for (const args of cases) expect(format(args, inspect).plain).toBe(nodeFormat(...args));
  });

  it('drops CSS styles', () => {
    output.log('%cbig%c normal', 'font-size: 40px', '');
    expect(text()).toEqual(['big normal']);
  });

  it('keeps the levels apart', () => {
    output.log('a');
    output.info('b');
    output.warn('c');
    output.error('d');
    output.debug('e');
    expect(lines).toEqual([['log', 'a'], ['info', 'b'], ['warn', 'c'], ['error', 'd'], ['debug', 'e']]);
  });

  it('indents groups, including every line of a value', () => {
    output.group('outer');
    output.group();
    output.log('one\ntwo');
    output.groupEnd();
    output.log('back');
    output.groupEnd();
    output.groupEnd();
    output.log('end');
    expect(text()).toEqual(['outer', '    one\n    two', '  back', 'end']);
  });

  it('counts', () => {
    output.count();
    output.count();
    output.count('x');
    output.countReset();
    output.count();
    expect(text()).toEqual(['default: 1', 'default: 2', 'x: 1', 'default: 1']);
  });

  it('measures time and complains about unknown timers', () => {
    output.time('t');
    output.timeLog('t', 'half way');
    output.timeEnd('t');
    output.timeEnd('t');
    expect(text()[0]).toMatch(/^t: [\d.]+ms half way$/);
    expect(text()[1]).toMatch(/^t: [\d.]+ms$/);
    expect(lines[2]).toEqual(['warn', 'No timer called “t” is running.']);
    expect(formatDuration(1.23456)).toBe('1.235ms');
    expect(formatDuration(2500)).toBe('2.500s');
    expect(formatDuration(90_500)).toBe('1:30.500 (m:ss.mmm)');
  });

  it('asserts and traces', () => {
    output.assert(true, 'fine');
    output.assert(false);
    output.assert(false, 'value %d', 1);
    output.trace('here');
    expect(lines).toEqual([
      ['error', 'Assertion failed'],
      ['error', 'Assertion failed: value 1'],
      ['log', 'Trace: here\n    at main (/a.js:1:1)'],
    ]);
  });

  it('draws tables', () => {
    output.table([{ name: 'Ada', born: 1815 }, { name: 'Alan', field: ['maths'] }]);
    output.table([1, 'two']);
    output.table({ a: { x: 1 }, b: { x: 2, y: 3 } }, ['x']);
    output.table(new Map([['k', 1]]));
    output.table('no table');
    expect(text()).toEqual([
      [
        '┌─────────┬────────┬──────┬─────────────┐',
        '│ (index) │ name   │ born │ field       │',
        '├─────────┼────────┼──────┼─────────────┤',
        "│ 0       │ 'Ada'  │ 1815 │             │",
        "│ 1       │ 'Alan' │      │ [ 'maths' ] │",
        '└─────────┴────────┴──────┴─────────────┘',
      ].join('\n'),
      '┌─────────┬────────┐\n│ (index) │ Values │\n├─────────┼────────┤\n│ 0       │ 1      │\n│ 1       │ \'two\'  │\n└─────────┴────────┘',
      '┌─────────┬───┐\n│ (index) │ x │\n├─────────┼───┤\n│ a       │ 1 │\n│ b       │ 2 │\n└─────────┴───┘',
      '┌───────────────────┬─────┬────────┐\n│ (iteration index) │ Key │ Values │\n├───────────────────┼─────┼────────┤\n│ 0                 │ \'k\' │ 1      │\n└───────────────────┴─────┴────────┘',
      'no table',
    ]);
  });

  it('clears', () => {
    output.clear();
    expect(cleared).toBe(1);
  });
});
