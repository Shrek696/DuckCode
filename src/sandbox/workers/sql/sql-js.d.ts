/** The part of sql.js that is used here. The package has no types of its own. */
declare module 'sql.js/dist/sql-wasm-browser.js' {
  export type Value = number | bigint | string | Uint8Array | null;

  export interface Statement {
    step(): boolean;
    get(params: null, options: { useBigInt: true }): Value[];
    getColumnNames(): string[];
    getSQL(): string;
    free(): boolean;
  }

  export interface StatementIterator extends IterableIterator<Statement> {
    getRemainingSQL(): string;
  }

  export interface Database {
    run(sql: string): Database;
    exec(sql: string): { columns: string[]; values: (string | number | Uint8Array | null)[][] }[];
    prepare(sql: string): Statement;
    iterateStatements(sql: string): StatementIterator;
    getRowsModified(): number;
    export(): Uint8Array<ArrayBuffer>;
    close(): void;
  }

  export interface SqlJs {
    Database: new (data?: Uint8Array | null) => Database;
  }

  export default function initSqlJs(config: {
    instantiateWasm(
      imports: WebAssembly.Imports,
      success: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void,
    ): object;
  }): Promise<SqlJs>;
}
