import type { SqlTask } from '../sandbox/workers/sql/worker';
import type { Run } from './run';
import type { RunRequest, SqlObject, SqlSession } from './types';

/** A file of the project that holds the database. */
export interface DatabaseFile {
  /** Its content, or null as long as it doesn't exist. */
  read(): Uint8Array | null;
  write(bytes: Uint8Array): void;
}

/** Has SQLite answer a question in the sandbox. */
export interface AskSqlite {
  (image: Uint8Array | null, task: SqlTask & { type: 'schema' }): Promise<SqlObject[]>;
  (image: Uint8Array | null, task: SqlTask & { type: 'file' }): Promise<Uint8Array>;
}

const MAGIC = 'SQLite format 3\0';

/**
 * The database SQL scripts work on.
 *
 * SQLite itself runs in the sandbox, in a new worker each time. What stays is
 * the database as a file, and it stays here: a script that hangs, crashes or is
 * stopped can't damage it.
 */
export class SqlDatabase implements SqlSession {
  readonly #ask: AskSqlite;
  readonly #listeners = new Set<() => void>();
  /** The database that isn't kept in a file. Null while it is empty. */
  #temporary: Uint8Array | null = null;
  #file: DatabaseFile | null = null;
  #known: { image: Uint8Array | null; schema: Promise<SqlObject[]> } | null = null;

  constructor(ask: AskSqlite) {
    this.#ask = ask;
  }

  /** Chooses what the session shows: a file of the project, or null for the temporary database. */
  open(file: DatabaseFile | null): void {
    this.#file = file;
    this.#changed();
  }

  schema(): Promise<SqlObject[]> {
    const image = this.#image();
    if (image === null) return Promise.resolve([]);
    if (this.#known?.image && sameBytes(this.#known.image, image)) return this.#known.schema;
    const schema = this.#ask(image, { type: 'schema' });
    this.#known = { image, schema };
    schema.catch(() => (this.#known = null));
    return schema;
  }

  exportDatabase(): Promise<Uint8Array> {
    return this.#ask(this.#image(), { type: 'file' });
  }

  async importDatabase(bytes: Uint8Array): Promise<void> {
    if (new TextDecoder('latin1').decode(bytes.subarray(0, MAGIC.length)) !== MAGIC) {
      throw new Error('This file isn’t an SQLite database.');
    }
    this.#replace(await this.#ask(bytes, { type: 'file' }));
  }

  resetDatabase(): Promise<void> {
    this.#replace(null);
    return Promise.resolve();
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** The database a run starts with. A project file comes from the copy the run was given. */
  imageFor({ database, files }: RunRequest): Uint8Array | null {
    if (!database) return this.#temporary;
    const content = files.files.find(({ path }) => path === database)?.content ?? null;
    return typeof content === 'string' ? new TextEncoder().encode(content) : content;
  }

  /** Keeps the database as a run left it. */
  save(run: Run, image: Uint8Array): void {
    const { database } = run.request;
    if (database) run.emit({ type: 'files', changes: [{ type: 'write', path: database, content: image }] });
    else this.#temporary = image;
    this.#changed();
  }

  /** Forgets everything, for the next project. */
  close(): void {
    this.#temporary = null;
    this.open(null);
  }

  #image(): Uint8Array | null {
    const image = this.#file ? this.#file.read() : this.#temporary;
    return image && image.length > 0 ? image : null;
  }

  #replace(image: Uint8Array | null): void {
    if (this.#file) this.#file.write(image ?? new Uint8Array());
    else this.#temporary = image;
    this.#changed();
  }

  #changed(): void {
    for (const listener of [...this.#listeners]) listener();
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
