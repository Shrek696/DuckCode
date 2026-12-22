import { describe, expect, it } from 'vitest';
import { fuzzyFilter, fuzzyMatch } from '../../../src/search/fuzzy';

const best = (query: string, ...items: string[]): string[] =>
  fuzzyFilter(query, items, (item) => item).map(({ item }) => item);

describe('fuzzyMatch', () => {
  it('finds letters in order, whatever their case', () => {
    expect(fuzzyMatch('wbts', 'src/workbench/tabs.ts')).not.toBeNull();
    expect(fuzzyMatch('MP', 'main.py')).not.toBeNull();
    expect(fuzzyMatch('xyz', 'main.py')).toBeNull();
    expect(fuzzyMatch('pym', 'main.py')).toBeNull();
    expect(fuzzyMatch('longer than text', 'a')).toBeNull();
  });

  it('reports where the letters are', () => {
    expect(fuzzyMatch('main', 'src/main.py')!.positions).toEqual([4, 5, 6, 7]);
    expect(fuzzyMatch('ab', 'ab')!.positions).toEqual([0, 1]);
  });

  it('prefers the file name over the folder', () => {
    expect(best('main', 'main/other.py', 'src/main.py')[0]).toBe('src/main.py');
  });

  it('prefers starts of words and complete names', () => {
    expect(best('ot', 'robot.ts', 'openTab.ts')[0]).toBe('openTab.ts');
    expect(best('app.ts', 'src/my-app.ts', 'src/app.tsx', 'src/app.ts')[0]).toBe('src/app.ts');
  });

  it('keeps the order without a query and respects the limit', () => {
    expect(best('', 'b', 'a')).toEqual(['b', 'a']);
    expect(fuzzyFilter('', ['a', 'b', 'c'], (item) => item, 2)).toHaveLength(2);
  });
});
