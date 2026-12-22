import { describe, expect, it, vi } from 'vitest';
import { SqlDatabase, type AskSqlite } from '../../../src/runtime/sql-database';
import type { Run } from '../../../src/runtime/run';
import type { RunRequest } from '../../../src/runtime/types';

const sqliteFile = (tail: string) => new TextEncoder().encode(`SQLite format 3\0${tail}`);

function create() {
  const asked: string[] = [];
  const ask = ((image: Uint8Array | null, task: { type: string }) => {
    asked.push(task.type);
    return Promise.resolve(task.type === 'schema' ? [{ name: 't' }] : (image ?? sqliteFile('empty')));
  }) as unknown as AskSqlite;
  return { database: new SqlDatabase(ask), asked };
}
const request = (more: Partial<RunRequest>): RunRequest => ({ runtime: 'sql', entry: '/a.sql', files: { files: [], dirs: [] }, ...more });

describe('SqlDatabase', () => {
  it('keeps a temporary database between runs until the project closes', async () => {
    const { database, asked } = create();
    const image = sqliteFile('one');
    const changed = vi.fn();
    database.onChange(changed);
    expect(await database.schema()).toEqual([]);
    expect(asked).toEqual([]);
    database.save({ request: request({}) } as Run, image);
    expect(database.imageFor(request({}))).toBe(image);
    expect(changed).toHaveBeenCalledTimes(1);
    database.close();
    expect(database.imageFor(request({}))).toBeNull();
  });

  it('asks for the schema once per content', async () => {
    const { database, asked } = create();
    database.save({ request: request({}) } as Run, sqliteFile('one'));
    await Promise.all([database.schema(), database.schema()]);
    await database.schema();
    expect(asked).toEqual(['schema']);
    database.save({ request: request({}) } as Run, sqliteFile('two'));
    await database.schema();
    expect(asked).toEqual(['schema', 'schema']);
  });

  it('works on a project file', async () => {
    const { database } = create();
    let content: Uint8Array | null = null;
    database.open({ read: () => content, write: (bytes) => (content = bytes) });
    expect(await database.schema()).toEqual([]);
    await database.importDatabase(sqliteFile('imported'));
    expect(content).toEqual(sqliteFile('imported'));
    expect(await database.schema()).toEqual([{ name: 't' }]);
    await database.resetDatabase();
    expect(content).toEqual(new Uint8Array());
    expect(await database.schema()).toEqual([]);

    const files = { files: [{ path: '/shop.db', content: 'text?' }], dirs: [] };
    expect(database.imageFor(request({ database: '/shop.db', files }))).toEqual(new TextEncoder().encode('text?'));
    expect(database.imageFor(request({ database: '/new.db', files }))).toBeNull();
    const emit = vi.fn();
    database.save({ request: request({ database: '/shop.db' }), emit } as unknown as Run, sqliteFile('run'));
    expect(emit).toHaveBeenCalledWith({ type: 'files', changes: [{ type: 'write', path: '/shop.db', content: sqliteFile('run') }] });
  });

  it('refuses files that are no databases', async () => {
    const { database } = create();
    await expect(database.importDatabase(new TextEncoder().encode('PK\u0003\u0004'))).rejects.toThrow('This file isn’t an SQLite database.');
    await expect(database.importDatabase(new Uint8Array())).rejects.toThrow('isn’t an SQLite database');
  });
});
