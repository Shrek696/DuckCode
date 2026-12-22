import { describe, expect, it } from 'vitest';
import { compileQuery, createPathFilter, replaceText, searchText, type SearchQuery } from '../../../src/search/engine';

const query = (text: string, options: Partial<SearchQuery> = {}): SearchQuery => ({
  text, caseSensitive: false, wholeWord: false, regex: false, include: '', exclude: '', ...options,
});
const find = (text: string, wanted: string, options?: Partial<SearchQuery>): string[] =>
  searchText(text, compileQuery(query(wanted, options))).map((match) => `${match.line}:${match.column}+${match.length}`);

describe('searchText', () => {
  const text = 'One fish\ntwo FISH\n\n  red fishes (a.b)\r\n';

  it('reports exact positions', () => {
    expect(find(text, 'fish')).toEqual(['1:5+4', '2:5+4', '4:7+4']);
    expect(find(text, 'fish', { caseSensitive: true })).toEqual(['1:5+4', '4:7+4']);
    expect(find(text, 'fish', { wholeWord: true })).toEqual(['1:5+4', '2:5+4']);
  });

  it('takes special characters literally unless it is a regular expression', () => {
    expect(find(text, 'a.b')).toEqual(['4:15+3']);
    expect(find('axb a.b', 'a.b')).toEqual(['1:5+3']);
    expect(find('axb a.b', 'a.b', { regex: true })).toEqual(['1:1+3', '1:5+3']);
    expect(find('$x (y)', '(y)')).toEqual(['1:4+3']);
  });

  it('knows words outside of English', () => {
    expect(find('ön önskan ön', 'ön', { wholeWord: true })).toEqual(['1:1+2', '1:11+2']);
    expect(find('räksmörgås', 'smör', { wholeWord: true })).toEqual([]);
  });

  it('handles anchors, empty matches and matches over several lines', () => {
    expect(find('a\nb\na', '^a$', { regex: true })).toEqual(['1:1+1', '3:1+1']);
    expect(find('abc', 'x*', { regex: true })).toEqual([]);
    expect(find('a\nb', 'a\\nb', { regex: true })).toEqual(['1:1+3']);
  });

  it('shortens long lines around the match', () => {
    const long = `${'x'.repeat(500)}needle${'y'.repeat(500)}`;
    const [match] = searchText(long, compileQuery(query('needle')));
    expect(match!.preview.length).toBeLessThan(260);
    expect(match!.preview.slice(match!.previewStart, match!.previewStart + match!.previewLength)).toBe('needle');
  });

  it('drops the indentation from previews', () => {
    const [match] = searchText('      return value', compileQuery(query('value')));
    expect(match!.preview).toBe('return value');
    expect(match!.previewStart).toBe(7);
  });

  it('says what is wrong with a pattern', () => {
    expect(() => compileQuery(query('(', { regex: true }))).toThrow(SyntaxError);
    expect(() => compileQuery(query('('))).not.toThrow();
  });
});

describe('createPathFilter', () => {
  const paths = ['/main.py', '/src/app.ts', '/src/lib/util.ts', '/tests/app.test.ts', '/node_modules/x/index.ts', '/docs/src.md'];
  const matching = (include: string, exclude = ''): string[] => paths.filter(createPathFilter({ include, exclude }));

  it('understands names, folders and wildcards', () => {
    expect(matching('*.py')).toEqual(['/main.py']);
    expect(matching('src')).toEqual(['/src/app.ts', '/src/lib/util.ts']);
    expect(matching('src/*')).toEqual(['/src/app.ts', '/src/lib/util.ts']);
    expect(matching('**/util.ts')).toEqual(['/src/lib/util.ts']);
    expect(matching('*.ts, *.md', 'tests')).toEqual(['/src/app.ts', '/src/lib/util.ts', '/node_modules/x/index.ts', '/docs/src.md']);
  });

  it('leaves dependencies out unless asked', () => {
    expect(matching('')).not.toContain('/node_modules/x/index.ts');
    expect(matching('node_modules')).toEqual(['/node_modules/x/index.ts']);
  });
});

describe('replaceText', () => {
  it('replaces everything, or only the chosen matches', () => {
    expect(replaceText('a a a', query('a'), 'b')).toBe('b b b');
    expect(replaceText('a a a', query('a'), 'b', new Set([2]))).toBe('a b a');
  });

  it('inserts text as it is without a regular expression', () => {
    expect(replaceText('price', query('price'), '$1 $& \\n')).toBe('$1 $& \\n');
  });

  it('fills in groups for regular expressions', () => {
    const regex = { regex: true };
    expect(replaceText('Ada Lovelace', query('(\\w+) (\\w+)', regex), '$2, $1')).toBe('Lovelace, Ada');
    expect(replaceText('a', query('(a)', regex), '$12 $$ $&')).toBe('a2 $ a');
    expect(replaceText('2026-12', query('(?<y>\\d+)-(?<m>\\d+)', regex), '$<m>/$<y>')).toBe('12/2026');
    expect(replaceText('a,b', query(',', regex), '\\n')).toBe('a\nb');
    expect(replaceText('x', query('x|(y)', regex), '[$1]')).toBe('[]');
  });
});
