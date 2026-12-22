import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Database, SqlJs } from 'sql.js/dist/sql-wasm-browser.js';
import { firstToken, hintFor, locate, positionOf, tokenize } from '../../../src/sandbox/workers/sql/locate';

/** SQLite itself finds the errors here, so these tests notice when its messages change. */
let db: Database;
beforeAll(async () => {
  const load = createRequire(import.meta.url)('sql.js') as () => Promise<SqlJs>;
  db = new (await load()).Database();
  db.run('CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL); CREATE TABLE notes (id, name)');
});

const errorOf = (sql: string): string | null => {
  try {
    db.prepare(sql).free();
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : null;
  }
};

/** The statement with the offending part in brackets. */
function marked(sql: string): string {
  const { start, end } = locate(sql, errorOf(sql)!, errorOf);
  return `${sql.slice(0, start)}⟦${sql.slice(start, end)}⟧${sql.slice(end)}`;
}

describe('locate', () => {
  it.each([
    ['SELECT * ⟦FORM⟧ users'],
    ['SELECT id, name, ⟦FROM⟧ users WHERE name = 1'],
    ['SELECT a, b FROM (SELECT 1 AS a, 2 AS b) WHERE (a = 1 AND b = 2 OR ⟦OR⟧ a = 3'],
    ['INSERT INTO users (id, name) VALUES (1, \'x\'⟦;⟧'],
    ['CREATE TABLE t (id INTEGER PRIMARY KEY ⟦AUTO_INCREMENT⟧, name TEXT)'],
    ['-- near "FROM" in a comment\nSELECT \'FORM\' /* FORM */ AS x ⟦FORM⟧ users'],
    ['SELECT ⟦nope⟧ FROM users'],
    ['SELECT "id", ⟦[Nope]⟧ FROM users'],
    ['SELECT id FROM users u JOIN ⟦missing⟧ m ON m.id = u.id'],
    ['SELECT ⟦u.nope⟧ FROM users u'],
    ['SELECT ⟦frobnicate⟧(id) FROM users'],
    ['SELECT ⟦id⟧ FROM users JOIN notes'],
    ['INSERT INTO users (id, ⟦nme⟧) VALUES (1, 2)'],
    ['CREATE TABLE ⟦users⟧ (id)'],
    ['INSERT INTO ⟦users⟧ VALUES (1)'],
    ['SELECT name FROM users WHERE ⟦(⟧'],
    ['⟦.⟧tables'],
  ])('finds the place in %s', (expected) => {
    expect(marked(expected.replace(/[⟦⟧]/g, ''))).toBe(expected);
  });
});

describe('tokenize', () => {
  it('skips blanks and comments, also unfinished ones', () => {
    const texts = (sql: string) => tokenize(sql).map(({ text }) => text);
    expect(texts('SELECT 1.5e3,x\'ab\' -- c\n/* d */ FROM "a""b" ;')).toEqual(['SELECT', '1.5e3', ',', 'x', "'ab'", 'FROM', '"a""b"', ';']);
    expect(texts("a->>'$.b' <> 'it''s' || `q` /* open")).toEqual(['a', '->>', "'$.b'", '<>', "'it''s'", '||', '`q`']);
    expect(texts('größe = \'unfinished')).toEqual(['größe', '=', "'unfinished"]);
    expect(firstToken('  -- nothing')).toEqual({ text: '', start: 0, end: 0 });
  });
});

describe('positionOf', () => {
  it('counts lines and columns from 1', () => {
    expect(positionOf('ab\ncd', 0)).toEqual({ line: 1, column: 1 });
    expect(positionOf('ab\ncd', 4)).toEqual({ line: 2, column: 2 });
  });
});

describe('hintFor', () => {
  it('helps people who know another database', () => {
    const hint = (sql: string) => hintFor(locate(sql, errorOf(sql)!, errorOf), errorOf(sql)!);
    expect(hint('SHOW TABLES')).toContain('sqlite_schema');
    expect(hint('.tables')).toContain('belong to the sqlite3 program');
    expect(hint('CREATE TABLE t (id INTEGER PRIMARY KEY AUTO_INCREMENT)')).toContain('AUTOINCREMENT');
    expect(hint('CREATE DATABASE shop')).toContain('every file is one database');
    expect(hint('SELECT * FORM users')).toBeNull();
  });
});
