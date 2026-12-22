import type { SimpleRequest } from '../../harness/main';
import { expect, openHarness, test } from '../../harness/fixture';

const sql = (code: string, more: Partial<SimpleRequest> = {}): SimpleRequest => ({
  runtime: 'sql', entry: '/main.sql', files: { '/main.sql': code, ...more.files }, ...(more.database !== undefined && { database: more.database }), ...(more.limits && { limits: more.limits }),
});
const tables = (events: { type: string }[]) => events.flatMap((event) => ('table' in event ? [event.table as { columns: string[]; rows: unknown[][]; rowsAffected?: number; rowCount: number; statement: string; truncated: boolean }] : []));

const SHOP = `-- A tiny shop
CREATE TABLE books (id INTEGER PRIMARY KEY, title TEXT NOT NULL, price REAL, cover BLOB);
INSERT INTO books (title, price, cover) VALUES ('Dune', 9.5, x'0102ff'), ('Emma', NULL, NULL);
SELECT * FROM books ORDER BY id;
`;

test.beforeEach(({ harness }) => harness.evaluate(() => window.harness.manager.sql.resetDatabase()));

test('runs a script and returns a table for every statement', async ({ run }) => {
  const outcome = await run(sql(SHOP));
  expect(outcome.stderr).toBe('');
  expect(outcome.result).toMatchObject({ exitCode: 0, reason: 'completed' });
  const [create, insert, select] = tables(outcome.events);
  expect(create).toMatchObject({ columns: [], rowCount: 0, statement: expect.stringMatching(/CREATE TABLE books/) as unknown });
  expect(create!.rowsAffected).toBeUndefined();
  expect(insert).toMatchObject({ columns: [], rowsAffected: 2 });
  expect(select).toMatchObject({
    columns: ['id', 'title', 'price', 'cover'],
    rows: [[1, 'Dune', 9.5, { blobBytes: 3, hex: '0102ff' }], [2, 'Emma', null, null]],
    rowCount: 2, truncated: false, statement: 'SELECT * FROM books ORDER BY id;',
  });
});

test('keeps the temporary database between runs, but not a stopped one', async ({ run }) => {
  await run(sql(SHOP));
  const stopped = await run(sql("DELETE FROM books; WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n) SELECT count(*) FROM n"), { stopAfterMs: 200 });
  expect(stopped.result.reason).toBe('stopped');
  const outcome = await run(sql('SELECT count(*) AS n FROM books'));
  expect(tables(outcome.events)[0]!.rows).toEqual([[2]]);
});

test('works on a database file of the project', async ({ run }) => {
  const first = await run(sql(SHOP, { database: '/data/shop.db' }));
  const file = first.files['/data/shop.db'] as number[];
  expect(String.fromCharCode(...file.slice(0, 15))).toBe('SQLite format 3');
  const files = { '/main.sql': 'UPDATE books SET price = 1; SELECT sum(price) FROM books', '/data/shop.db': new Uint8Array(file) };
  const second = await run({ runtime: 'sql', entry: '/main.sql', files, database: '/data/shop.db' });
  expect(tables(second.events).map(({ rows, rowsAffected }) => rowsAffected ?? rows)).toEqual([2, [[2]]]);
  // Reading alone doesn't touch the file.
  const third = await run({ runtime: 'sql', entry: '/main.sql', files: { ...files, '/main.sql': 'SELECT * FROM books' }, database: '/data/shop.db' });
  expect(third.events.some(({ type }) => type === 'files')).toBe(false);
  // The temporary database never saw any of this.
  const temporary = await run(sql('SELECT count(*) FROM sqlite_schema'));
  expect(tables(temporary.events)[0]!.rows).toEqual([[0]]);
});

test('Python can read the same file', async ({ run }) => {
  const first = await run(sql(SHOP, { database: '/shop.db' }));
  const outcome = await run({
    runtime: 'python', entry: '/main.py',
    files: {
      '/main.py': 'import sqlite3\ndb = sqlite3.connect("shop.db")\nprint(db.execute("SELECT title FROM books ORDER BY id").fetchall())',
      '/shop.db': new Uint8Array(first.files['/shop.db'] as number[]),
    },
  });
  expect(outcome.stderr).toBe('');
  expect(outcome.stdout).toBe("[('Dune',), ('Emma',)]\n");
});

test('points at the mistake and keeps what ran before it', async ({ run }) => {
  const outcome = await run(sql("CREATE TABLE t (a);\nINSERT INTO t VALUES (1);\n\nSELECT *\n  FORM t;\nDROP TABLE t;"));
  expect(outcome.result).toMatchObject({ exitCode: 1, reason: 'error' });
  expect(outcome.stderr).toBe('/main.sql:5:3: error: near "FORM": syntax error\n  5 |   FORM t;\n    |   ~~~~\n');
  expect(outcome.events).toContainEqual({
    type: 'diagnostic',
    diagnostic: { path: '/main.sql', line: 5, column: 3, endLine: 5, endColumn: 7, severity: 'error', message: 'near "FORM": syntax error', source: 'SQLite' },
  });
  expect(tables((await run(sql('SELECT a FROM t'))).events)[0]!.rows).toEqual([[1]]);

  const constraint = await run(sql('CREATE TABLE u (a UNIQUE);\nINSERT INTO u VALUES (1);\n  INSERT INTO u VALUES (1);'));
  expect(constraint.stderr).toContain('/main.sql:3:3: error: UNIQUE constraint failed: u.a');
  const inline = await run({ runtime: 'sql', entry: '', code: 'SELECT nope', files: {} });
  expect(inline.stderr).toBe('line 1: error: no such column: nope\n  1 | SELECT nope\n    |        ~~~~\n');
  expect(inline.events.some(({ type }) => type === 'diagnostic')).toBe(false);
});

test('handles triggers, transactions and RETURNING', async ({ run }) => {
  const outcome = await run(
    sql(`CREATE TABLE t (a); CREATE TABLE log (what);
CREATE TRIGGER watch AFTER INSERT ON t BEGIN INSERT INTO log VALUES ('added ' || new.a); END;
WITH x(a) AS (VALUES (1), (2)) INSERT INTO t SELECT a FROM x RETURNING a * 10 AS ten;
SELECT group_concat(what, ', ') FROM log;
BEGIN; DELETE FROM t;`),
  );
  const [, , , insert, log] = tables(outcome.events);
  expect(insert).toMatchObject({ columns: ['ten'], rows: [[10], [20]], rowsAffected: 2 });
  expect(log!.rows).toEqual([['added 1, added 2']]);
  expect(outcome.stderr).toBe('The script ended inside a transaction, so nothing since BEGIN was kept. Add COMMIT to keep it.\n');
  expect(tables((await run(sql('SELECT count(*) FROM t'))).events)[0]!.rows).toEqual([[2]]);
});

test('limits what a table holds, and counts the rest', async ({ run }) => {
  const outcome = await run(sql('WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < 25000) SELECT x, 9007199254740993 FROM n'));
  const [table] = tables(outcome.events);
  expect(table).toMatchObject({ rowCount: 25_000, truncated: true });
  expect(table!.rows).toHaveLength(10_000);
  expect(table!.rows[1]).toEqual([2, '9007199254740993']);
});

test('describes, exports, imports and resets the database', async ({ harness, run }) => {
  await run(sql(`${SHOP} CREATE VIEW cheap AS SELECT * FROM books WHERE price < 10; CREATE INDEX by_title ON books (title);`));
  const outcome = await harness.evaluate(async () => {
    const { sql: session } = window.harness.manager;
    let changes = 0;
    const unsubscribe = session.onChange(() => changes++);
    const before = await session.schema();
    const file = await session.exportDatabase();
    await session.resetDatabase();
    const empty = await session.schema();
    const emptyFile = await session.exportDatabase();
    await session.importDatabase(file);
    const after = await session.schema();
    const damaged = file.slice();
    damaged.fill(0xff, 100, 4000);
    const errors = await Promise.all([damaged, new Uint8Array([1, 2, 3])].map((bytes) => session.importDatabase(bytes).then(() => 'accepted', (error: Error) => error.message)));
    unsubscribe();
    return { before, empty, after, changes, emptyHeader: new TextDecoder().decode(emptyFile.slice(0, 15)), errors, still: (await session.schema()).length };
  });
  expect(outcome.before).toEqual([
    {
      type: 'table', name: 'books', rowCount: 2,
      columns: [
        { name: 'id', type: 'INTEGER', primaryKey: true, notNull: false }, { name: 'title', type: 'TEXT', primaryKey: false, notNull: true },
        { name: 'price', type: 'REAL', primaryKey: false, notNull: false }, { name: 'cover', type: 'BLOB', primaryKey: false, notNull: false },
      ],
    },
    { type: 'view', name: 'cheap', rowCount: null, columns: expect.arrayContaining([expect.objectContaining({ name: 'title' })]) as unknown },
    { type: 'index', name: 'by_title', rowCount: null, columns: [] },
  ]);
  expect(outcome.empty).toEqual([]);
  expect(outcome.emptyHeader).toBe('SQLite format 3');
  expect(outcome.after).toEqual(outcome.before);
  expect(outcome.changes).toBe(2);
  expect(outcome.errors[0]).toMatch(/malformed|damaged|not a database/);
  expect(outcome.errors[1]).toBe('This file isn’t an SQLite database.');
  expect(outcome.still).toBe(3);
});

test('is the version its description names, and starts without a run', async ({ browser }) => {
  const page = await openHarness(browser);
  const outcome = await page.evaluate(async () => {
    const { manager, run } = window.harness;
    const schema = await manager.sql.schema();
    const { events } = await run({ runtime: 'sql', entry: '', code: 'SELECT sqlite_version()', files: {} });
    const table = events.find((event) => event.type === 'table');
    return { schema, engine: manager.descriptor('sql').engine, version: table?.type === 'table' ? String(table.table.rows[0]![0]) : '' };
  });
  expect(outcome.schema).toEqual([]);
  expect(outcome.engine).toContain(`SQLite ${outcome.version.split('.').slice(0, 2).join('.')} `);
  await page.context().close();
});
