import type { ResultTable, SqlValue } from '../../runtime/types';
import type { Diagnostic } from '../../shared/types';
import { isWithin } from '../../vfs/paths';
import { pad, textWidth, truncate } from '../unicode';
import { bold, cyan, quiet, red, yellow } from './paint';

/** Everything the shell shows as rows and columns. */

export function formatSize(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  const units = ['kB', 'MB', 'GB'];
  let value = bytes / 1000;
  let unit = 0;
  while (value >= 999.5 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

export function formatDuration(ms: number): string {
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
  return `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`;
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString('en')} ${count === 1 ? one : many}`;
}

/** The way someone in `cwd` would write the path. */
export function relativePath(path: string, cwd: string): string {
  if (path === cwd) return '.';
  if (!isWithin(path, cwd)) return path;
  return path.slice(cwd === '/' ? 1 : cwd.length + 1);
}

/** Names next to each other, read from top to bottom, like `ls` does it. */
export function inColumns(names: { text: string; shown?: string }[], width: number): string {
  if (names.length === 0) return '';
  const widths = names.map(({ text }) => textWidth(text));
  let rows = names.length;
  let sizes = [Math.max(...widths)];
  for (let columns = Math.min(names.length, Math.max(1, Math.floor(width / 3))); columns > 1; columns--) {
    const height = Math.ceil(names.length / columns);
    const fitting = Array.from({ length: Math.ceil(names.length / height) }, (_, column) =>
      Math.max(...widths.slice(column * height, (column + 1) * height)),
    );
    if (fitting.reduce((sum, size) => sum + size + 2, -2) >= width) continue;
    rows = height;
    sizes = fitting;
    break;
  }
  return Array.from({ length: rows }, (_, row) => {
    const line = sizes.map((size, column) => {
      const index = column * rows + row;
      const name = names[index];
      if (!name) return '';
      const isLast = index + rows >= names.length;
      return (name.shown ?? name.text) + (isLast ? '' : ' '.repeat(size - widths[index]! + 2));
    });
    return `${line.join('')}\n`;
  }).join('');
}

/* --------------------------------------------------------- SQL ---------- */

const MAX_ROWS = 50;
const MIN_COLUMN = 5;

/** A result as text that fits the width. Without colours it is complete, for files and pipes. */
export function formatTable(table: ResultTable, width: number, colours = true): string {
  const { columns, rows, rowCount, rowsAffected } = table;
  const say = (text: string): string => (colours ? quiet(text) : text);
  if (columns.length === 0) return rowsAffected === undefined ? '' : `${say(`${plural(rowsAffected, 'row')} changed`)}\n`;

  const shown = colours ? rows.slice(0, MAX_ROWS) : rows;
  const cells = shown.map((row) => columns.map((_, index) => cellText(row[index] ?? null)));
  const natural = columns.map((name, index) => Math.max(textWidth(oneLine(name)), 1, ...cells.map((row) => textWidth(row[index]!))));
  const fitted = colours ? fitColumns(natural, width) : natural;
  const isNumber = (value: SqlValue | undefined): boolean => typeof value === 'number' || value === null;
  const numeric = columns.map((_, index) => shown.some((row) => row[index] !== null) && shown.every((row) => isNumber(row[index])));

  const line = (texts: string[], paint: (text: string, column: number) => string): string =>
    fitted
      .map((size, column) => ` ${paint(pad(truncate(texts[column]!, size), size, numeric[column] ? 'right' : 'left'), column)} `)
      .join(say('│'))
      .trimEnd();
  const head = line(columns.map(oneLine), (text) => (colours ? bold(text) : text));
  const rule = say(fitted.map((size) => '─'.repeat(size + 2)).join('┼'));
  const body = cells.map((row, index) => line(row, (text, column) => (shown[index]![column] === null ? say(text) : text)));

  const notes: string[] = [];
  const left = Math.max(rowCount, rows.length) - shown.length;
  notes.push(left > 0 ? `${plural(left, 'more row')}, see SQL results` : plural(rowCount, 'row'));
  if (fitted.length < columns.length) notes.push(`${plural(columns.length - fitted.length, 'more column')}`);
  return `${[head, rule, ...body].join('\n')}\n${colours ? `${say(`(${notes.join(', ')})`)}\n` : ''}`;
}

function cellText(value: SqlValue): string {
  if (value === null) return 'NULL';
  if (typeof value === 'object') return `<${plural(value.blobBytes, 'byte')}>`;
  return oneLine(String(value));
}

const oneLine = (text: string): string => text.replace(/\r?\n/g, '↵').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ');

/** Shortens the widest columns first, and leaves out what still doesn't fit. */
function fitColumns(natural: number[], width: number): number[] {
  const sizes = [...natural];
  const total = (): number => sizes.reduce((sum, size) => sum + size + 3, -1);
  while (total() > width) {
    const widest = Math.max(...sizes);
    if (widest > MIN_COLUMN) {
      const wide = sizes.filter((size) => size === widest).length;
      const second = Math.max(MIN_COLUMN, ...sizes.filter((size) => size < widest));
      const target = Math.max(second, Math.floor(widest - (total() - width) / wide));
      for (const [index, size] of sizes.entries()) if (size === widest) sizes[index] = target;
    } else if (sizes.length > 1) {
      sizes.pop();
    } else {
      break;
    }
  }
  return sizes;
}

/* -------------------------------------------------- Type checking -------- */

/** One line for each error, in the form `tsc` uses. The paths become links. */
export function formatDiagnostics(diagnostics: Diagnostic[], cwd: string): string {
  return diagnostics
    .map(({ path, line, column, severity, code, message }) => {
      const place = `${cyan(relativePath(path, cwd))}:${yellow(String(line))}:${yellow(String(column))}`;
      const kind = severity === 'error' ? red('error') : yellow(severity);
      return `${place} - ${kind}${code ? quiet(` ${code}`) : ''}: ${message.replace(/\n/g, '\n  ')}\n`;
    })
    .join('');
}
