import * as monaco from 'monaco-editor/editor/editor.api.js';
import type { SqlObject } from '../runtime/types';

const KEYWORDS = (
  'SELECT FROM WHERE GROUP BY HAVING ORDER LIMIT OFFSET INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE VIEW INDEX ' +
  'TRIGGER DROP ALTER ADD COLUMN RENAME TO PRIMARY KEY FOREIGN REFERENCES UNIQUE NOT NULL DEFAULT CHECK AUTOINCREMENT ' +
  'JOIN INNER LEFT RIGHT FULL OUTER CROSS NATURAL ON USING AS DISTINCT ALL UNION INTERSECT EXCEPT CASE WHEN THEN ELSE ' +
  'END AND OR IN BETWEEN LIKE GLOB IS EXISTS ASC DESC WITH RECURSIVE BEGIN COMMIT ROLLBACK TRANSACTION PRAGMA EXPLAIN ' +
  'QUERY PLAN IF RETURNING CONFLICT DO NOTHING OVER PARTITION WINDOW ROWS PRECEDING FOLLOWING CURRENT ROW'
).split(' ');
const TYPES = 'INTEGER TEXT REAL BLOB NUMERIC BOOLEAN DATE DATETIME VARCHAR'.split(' ');
const FUNCTIONS = (
  'count sum avg min max total group_concat abs round length lower upper trim ltrim rtrim substr replace instr ' +
  'coalesce ifnull nullif iif typeof date time datetime julianday strftime unixepoch random printf json json_extract ' +
  'json_array json_object json_each row_number rank dense_rank lag lead first_value last_value ntile'
).split(' ');

let readSchema: () => Promise<SqlObject[]> = () => Promise.resolve([]);

/** Lets the editor offer the tables and columns of the open database. */
export function setSqlSchemaSource(source: () => Promise<SqlObject[]>): void {
  readSchema = source;
}

export function setUpSql(): void {
  monaco.languages.onLanguageEncountered('sql', () => {
    monaco.languages.registerCompletionItemProvider('sql', { triggerCharacters: ['.'], provideCompletionItems });
  });
}

async function provideCompletionItems(
  model: monaco.editor.ITextModel,
  position: monaco.Position,
): Promise<monaco.languages.CompletionList> {
  const word = model.getWordUntilPosition(position);
  const range = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
  const before = model.getLineContent(position.lineNumber).slice(0, word.startColumn - 1);
  const objects = await readSchema().catch(() => []);
  const { CompletionItemKind } = monaco.languages;
  const item = (label: string, kind: monaco.languages.CompletionItemKind, detail: string, rank: string) => ({
    label, kind, detail, insertText: /^\w+$/.test(label) ? label : `"${label.replaceAll('"', '""')}"`, range,
    sortText: `${rank}${label}`,
  });
  const columnsOf = (object: SqlObject) =>
    object.columns.map((column) =>
      item(column.name, CompletionItemKind.Field, `${object.name}, ${column.type || 'any type'}`, '0'),
    );

  const qualifier = /(\w+)\.$/.exec(before)?.[1]?.toLowerCase();
  if (qualifier) {
    // "o." may stand for a table that was given a short name further up.
    const alias = new RegExp(`\\b(\\w+)(?:\\s+as)?\\s+${qualifier}\\b`, 'gi');
    const names = new Set([qualifier, ...[...model.getValue().matchAll(alias)].map((match) => match[1]!.toLowerCase())]);
    return { suggestions: objects.filter((object) => names.has(object.name.toLowerCase())).flatMap(columnsOf) };
  }

  const upper = !/^[a-z]/.test(word.word);
  return {
    suggestions: [
      ...objects
        .filter((object) => object.type === 'table' || object.type === 'view')
        .flatMap((object) => [
          item(object.name, CompletionItemKind.Class, object.type === 'view' ? 'View' : 'Table', '1'),
          ...columnsOf(object).map((column) => ({ ...column, sortText: `2${column.label}` })),
        ]),
      ...FUNCTIONS.map((name) => item(name, CompletionItemKind.Function, 'Function', '3')),
      ...[...new Set([...KEYWORDS, ...TYPES])].map((name) => ({
        ...item(name, CompletionItemKind.Keyword, 'Keyword', '4'),
        insertText: upper ? name : name.toLowerCase(),
      })),
    ],
  };
}
