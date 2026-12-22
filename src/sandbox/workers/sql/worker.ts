import initSqlJs, { type Database, type SqlJs, type Statement, type Value } from 'sql.js/dist/sql-wasm-browser.js';
import { excerpt } from '../../../runtime/excerpt';
import type { SqlObject, SqlValue } from '../../../runtime/types';
import { serveEngine, type BaseConfig, type Program } from '../kernel';
import { firstToken, hintFor, locate, positionOf, tokenize } from './locate';

/** SQLite. Gets the database as a file and hands the changed file back. */
export interface SqlConfig extends BaseConfig {
  /** Null for a new, empty database. */
  database: Uint8Array | null;
  task: SqlTask;
}

export type SqlTask =
  /** `path` is null for SQL that isn't in a project file. */
  | { type: 'script'; sql: string; path: string | null }
  /** Answers with `SqlObject[]`. */
  | { type: 'schema' }
  /** Answers with the file, after checking that it is a sound database. */
  | { type: 'file' };

/** What a result table keeps. The rest is only counted, and even that has an end. */
const MAX_ROWS = 10_000;
const MAX_TABLE_CHARS = 4_000_000;
const MAX_CELL_CHARS = 100_000;
const MAX_COUNTED_ROWS = 5_000_000;
const BLOB_PREVIEW_BYTES = 32;

let sqlite: SqlJs;

serveEngine<SqlConfig>({
  async boot(assets) {
    const engine = assets['sqlite.wasm'] as WebAssembly.Module;
    sqlite = await initSqlJs({
      instantiateWasm(imports, success) {
        void WebAssembly.instantiate(engine, imports).then((instance) => success(instance, engine));
        return {};
      },
    });
  },

  async run(program, { database, task }) {
    const db = new sqlite.Database(database);
    program.started();
    if (task.type === 'script') return runScript(program, db, database, task);
    await program.request('answer', task.type === 'schema' ? readSchema(db) : checkedFile(db));
    return 0;
  },
});

async function runScript(
  program: Program,
  db: Database,
  before: Uint8Array | null,
  { sql, path }: { sql: string; path: string | null },
): Promise<number> {
  const statements = db.iterateStatements(sql);
  let exitCode = 0;
  for (;;) {
    const start = sql.length - statements.getRemainingSQL().length;
    try {
      const { value: statement, done } = statements.next();
      if (done) break;
      program.emit({ type: 'table', table: execute(program, db, statement as Statement) });
    } catch (error) {
      explain(program, db, sql, start, path, error);
      exitCode = 1;
      break;
    }
  }
  if (rollBack(db)) {
    program.stderr('The script ended inside a transaction, so nothing since BEGIN was kept. Add COMMIT to keep it.\n');
  }
  const after = db.export();
  if (!sameBytes(before, after)) await program.request('save', after);
  return exitCode;
}

function execute(program: Program, db: Database, statement: Statement) {
  const startedAt = performance.now();
  const columns = statement.getColumnNames();
  const rows: SqlValue[][] = [];
  let rowCount = 0;
  let chars = 0;
  while (statement.step()) {
    rowCount++;
    if (rows.length < MAX_ROWS && chars < MAX_TABLE_CHARS) {
      const row = statement.get(null, { useBigInt: true }).map(toSqlValue);
      chars += row.reduce<number>((sum, cell) => sum + (typeof cell === 'string' ? cell.length : 8), 0);
      rows.push(row);
    } else if (rowCount >= MAX_COUNTED_ROWS) {
      program.stderr(`This query returns more than ${MAX_COUNTED_ROWS.toLocaleString('en')} rows and was cut off there. Add LIMIT to ask for fewer.\n`);
      break;
    }
  }
  const text = statement.getSQL().trim();
  return {
    statement: text,
    columns,
    rows,
    rowCount,
    truncated: rows.length < rowCount,
    ...(changesRows(text) && { rowsAffected: db.getRowsModified() }),
    durationMs: performance.now() - startedAt,
  };
}

/** INSERT, UPDATE and DELETE, also behind WITH. */
function changesRows(sql: string): boolean {
  const CHANGES = /^(insert|replace|update|delete)$/i;
  let depth = 0;
  for (const { text } of tokenize(sql)) {
    if (text === '(') depth++;
    else if (text === ')') depth--;
    else if (depth === 0 && CHANGES.test(text)) return true;
    else if (depth === 0 && /^(select|create|drop|alter|pragma|explain|begin|commit|end|rollback|savepoint|release|attach|detach|vacuum|analyze|reindex|values)$/i.test(text)) return false;
  }
  return false;
}

function toSqlValue(value: Value): SqlValue {
  if (typeof value === 'bigint') {
    // Numbers in JavaScript are exact up to 2^53. Larger ones stay readable as text.
    const number = Number(value);
    return Number.isSafeInteger(number) ? number : value.toString();
  }
  if (typeof value === 'string') return value.length > MAX_CELL_CHARS ? `${value.slice(0, MAX_CELL_CHARS)}…` : value;
  if (value instanceof Uint8Array) {
    const preview = [...value.subarray(0, BLOB_PREVIEW_BYTES)].map((byte) => byte.toString(16).padStart(2, '0'));
    return { blobBytes: value.length, hex: preview.join('') };
  }
  return value;
}

/** Prints an error with the line it is in and reports it as a diagnostic. */
function explain(program: Program, db: Database, sql: string, start: number, path: string | null, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  const statement = firstStatement(sql.slice(start));
  // Only errors of the compiler are about a certain word. Others, such as a
  // violated constraint, are about the statement.
  const token = errorOf(db, statement) === null ? firstToken(statement) : locate(statement, message, (part) => errorOf(db, part));
  const { line, column } = positionOf(sql, start + token.start);
  const lineText = sql.split('\n')[line - 1]!.replace(/\r$/, '');
  const endColumn = Math.max(column + 1, Math.min(column + token.end - token.start, lineText.length + 1));

  const where = path === null ? `line ${line}` : `${path}:${line}:${column}`;
  program.stderr(`${excerpt(where, message, { line, column, endColumn }, lineText)}\n`);
  const hint = hintFor(token, message);
  if (hint) program.stderr(`${hint}\n`);
  if (path !== null) {
    program.emit({
      type: 'diagnostic',
      diagnostic: { path, line, column, endLine: line, endColumn, severity: 'error', message, source: 'SQLite' },
    });
  }
}

/** Up to the semicolon that ends it, or everything if there is none. */
function firstStatement(sql: string): string {
  let depth = 0;
  for (const [index, { text, end }] of tokenize(sql).entries()) {
    // Triggers contain statements of their own between BEGIN and END. At the
    // start of a statement both words are about transactions.
    if (index > 0 && /^(begin|case)$/i.test(text)) depth++;
    else if (index > 0 && /^end$/i.test(text)) depth--;
    else if (text === ';' && depth <= 0) return sql.slice(0, end);
  }
  return sql;
}

function errorOf(db: Database, sql: string): string | null {
  try {
    db.prepare(sql).free();
    return null;
  } catch (error) {
    // Nothing but blanks is reported as a plain string and isn't an error here.
    return error instanceof Error ? error.message : null;
  }
}

/** True when a transaction was still open. */
function rollBack(db: Database): boolean {
  try {
    db.run('BEGIN');
    db.run('ROLLBACK');
    return false;
  } catch {
    db.run('ROLLBACK');
    return true;
  }
}

function readSchema(db: Database): SqlObject[] {
  const [found] = db.exec(
    `SELECT type, name FROM sqlite_schema WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
     ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'view' THEN 1 WHEN 'index' THEN 2 ELSE 3 END, name COLLATE NOCASE`,
  );
  return (found?.values ?? []).map(([type, name]) => {
    const object = { type: type as SqlObject['type'], name: String(name), columns: [], rowCount: null };
    if (type !== 'table' && type !== 'view') return object;
    const quoted = `"${String(name).replaceAll('"', '""')}"`;
    return { ...object, columns: readColumns(db, quoted), rowCount: type === 'table' ? countRows(db, quoted) : null };
  });
}

function readColumns(db: Database, table: string): SqlObject['columns'] {
  try {
    const [info] = db.exec(`SELECT name, type, pk, "notnull" FROM pragma_table_xinfo(${table}) WHERE hidden <> 1`);
    return (info?.values ?? []).map(([name, type, pk, notNull]) => ({
      name: String(name),
      type: String(type),
      primaryKey: pk !== 0,
      notNull: notNull !== 0,
    }));
  } catch {
    // A view can refer to a table that is gone.
    return [];
  }
}

function countRows(db: Database, table: string): number | null {
  try {
    return Number(db.exec(`SELECT count(*) FROM ${table}`)[0]!.values[0]![0]);
  } catch {
    return null;
  }
}

function checkedFile(db: Database): Uint8Array {
  const problem = db.exec('PRAGMA quick_check(1)')[0]?.values[0]?.[0];
  if (problem !== 'ok') throw new Error(`The database is damaged: ${String(problem)}`);
  // An empty database has no file format yet. This writes one.
  db.run('VACUUM');
  return db.export();
}

function sameBytes(a: Uint8Array | null, b: Uint8Array): boolean {
  if ((a?.length ?? 0) !== b.length) return false;
  for (let i = 0; i < b.length; i++) if (a![i] !== b[i]) return false;
  return true;
}
