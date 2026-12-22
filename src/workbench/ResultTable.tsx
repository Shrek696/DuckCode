import { useMemo, useState, type CSSProperties } from 'react';
import { saveToDisk } from '../app/pick-files';
import { formatDuration } from '../app/runs';
import { plural } from '../app/text';
import type { ResultTable, SqlValue } from '../runtime/types';
import { IconButton } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { toast } from '../ui/toast';
import { useVirtualRows } from '../ui/virtual';
import styles from './ResultTable.module.css';

const ROW = 27;
/** Taller tables scroll by themselves. */
const MAX_VISIBLE = 14;

interface Sort {
  column: number;
  descending: boolean;
}

/** The rows of one statement: sortable, copyable and fast with thousands of rows. */
export function ResultTableView({ table }: { table: ResultTable }) {
  const [sort, setSort] = useState<Sort | null>(null);
  const rows = useMemo(() => {
    if (!sort) return table.rows;
    const { column, descending } = sort;
    return table.rows.toSorted((a, b) => compareValues(a[column]!, b[column]!) * (descending ? -1 : 1));
  }, [table, sort]);
  const template = useMemo(() => columnWidths(table), [table]);
  const list = useVirtualRows(rows.length, ROW);

  const toggle = (column: number): void =>
    setSort((previous) =>
      previous?.column !== column ? { column, descending: false } : previous.descending ? null : { column, descending: true },
    );
  const copy = async (): Promise<void> => {
    await navigator.clipboard.writeText(toDelimited(table.columns, rows, '\t'));
    toast({ title: `Copied ${plural(rows.length, 'row')}`, detail: 'Paste them into a spreadsheet.' });
  };

  const numeric = table.columns.map((_, column) => table.rows.some((row) => typeof row[column] === 'number'));
  return (
    <figure className={styles.table}>
      <figcaption>
        <code className="truncate">{oneLine(table.statement)}</code>
        <span>
          {plural(table.rowCount, 'row')}
          {table.truncated && `, the first ${table.rows.length.toLocaleString('en')} shown`} in {formatDuration(table.durationMs)}
        </span>
        <IconButton icon="copy" size={15} label="Copy the rows" onClick={() => void copy()} />
        <IconButton
          icon="download"
          size={15}
          label="Save as CSV"
          onClick={() => saveToDisk('result.csv', `\ufeff${toDelimited(table.columns, rows, ',')}`, 'text/csv')}
        />
      </figcaption>
      <div
        ref={list.scroller}
        role="table"
        aria-label={oneLine(table.statement)}
        aria-rowcount={rows.length + 1}
        tabIndex={0}
        className={styles.grid}
        style={{ '--columns': template, maxHeight: ROW * (MAX_VISIBLE + 1) + 14 } as CSSProperties}
      >
        <div role="row" className={styles.head}>
          <span role="columnheader" aria-label="Row" />
          {table.columns.map((name, column) => (
            <button
              key={column}
              type="button"
              role="columnheader"
              data-number={numeric[column] || undefined}
              aria-sort={sort?.column === column ? (sort.descending ? 'descending' : 'ascending') : 'none'}
              onClick={() => toggle(column)}
            >
              <span className="truncate">{name}</span>
              {sort?.column === column && <Icon name={sort.descending ? 'chevron-down' : 'chevron-up'} size={12} />}
            </button>
          ))}
        </div>
        {rows.length === 0 && <p className={styles.none}>No rows</p>}
        <div style={{ height: list.height }}>
          <div style={{ transform: `translateY(${list.offset}px)` }}>
            {rows.slice(list.start, list.end).map((row, index) => (
              <div key={list.start + index} role="row" aria-rowindex={list.start + index + 2} className={styles.row}>
                <span role="rowheader">{list.start + index + 1}</span>
                {row.map((value, column) => (
                  <Cell key={column} value={value} />
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
    </figure>
  );
}

function Cell({ value }: { value: SqlValue }) {
  const text = display(value);
  return (
    <span
      role="cell"
      className="selectable truncate"
      data-kind={value === null ? 'null' : typeof value === 'number' ? 'number' : typeof value === 'object' ? 'blob' : undefined}
      title={text.length > 40 ? text.slice(0, 2000) : undefined}
    >
      {text}
    </span>
  );
}

function display(value: SqlValue): string {
  if (value === null) return 'NULL';
  if (typeof value === 'object') return `${plural(value.blobBytes, 'byte')} ${value.hex.slice(0, 24)}`;
  return String(value);
}

/** The order SQLite itself uses: NULL, then numbers, then text, then blobs. */
export function compareValues(a: SqlValue, b: SqlValue): number {
  const rank = (value: SqlValue): number =>
    value === null ? 0 : typeof value === 'number' ? 1 : typeof value === 'string' ? 2 : 3;
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'string' && typeof b === 'string') return a.localeCompare(b, undefined, { numeric: true });
  return 0;
}

function columnWidths({ columns, rows }: ResultTable): string {
  const sample = rows.slice(0, 200);
  const widths = columns.map((name, column) => {
    const longest = Math.max(name.length + 2, ...sample.map((row) => display(row[column]!).length));
    const width = Math.min(46, Math.max(6, longest + 2));
    // Every row is a grid of its own, so the widths can't depend on its content.
    return `minmax(${width}ch, ${width}fr)`;
  });
  return `${Math.max(3, String(rows.length).length + 2)}ch ${widths.join(' ')}`;
}

export function toDelimited(columns: string[], rows: SqlValue[][], separator: ',' | '\t'): string {
  const escape = (value: SqlValue): string => {
    const text = value === null ? '' : typeof value === 'object' ? value.hex : String(value);
    if (separator === '\t') return text.replace(/[\t\r\n]+/g, ' ');
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return [columns.map(escape), ...rows.map((row) => row.map(escape))].map((row) => row.join(separator)).join('\r\n');
}

/** A statement without its comments and line breaks. */
export function oneLine(statement: string): string {
  return statement.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').trim();
}
