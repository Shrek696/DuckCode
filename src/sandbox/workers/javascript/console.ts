import type { ConsoleLevel } from '../../../runtime/types';
import { inspect, type InspectOptions } from './inspect';
import { concat, mapText, pad, paint, text, type Styled } from './styled';

export interface ConsoleSink {
  write(level: ConsoleLevel, message: Styled): void;
  clear(): void;
  /** The current call stack, already mapped to project files. */
  trace(): string;
  options: Partial<InspectOptions>;
}

/** The `console` of a program, with everything that is useful in a terminal. */
export function createConsole(sink: ConsoleSink): Console {
  let indent = '';
  const counts = new Map<string, number>();
  const timers = new Map<string, number>();
  const show = (value: unknown, options?: Partial<InspectOptions>): Styled =>
    inspect(value, { ...sink.options, ...options });

  const write = (level: ConsoleLevel, message: Styled): void => {
    const indented = indent === '' ? message : mapText(message, (line) => indent + line.replaceAll('\n', `\n${indent}`));
    sink.write(level, indented);
  };
  const log = (level: ConsoleLevel) => (...args: unknown[]) => write(level, format(args, show));
  const elapsed = (label: string): Styled | null => {
    const start = timers.get(label);
    if (start !== undefined) return text(`${label}: ${formatDuration(performance.now() - start)}`);
    write('warn', text(`No timer called “${label}” is running.`));
    return null;
  };

  return {
    log: log('log'),
    info: log('info'),
    debug: log('debug'),
    warn: log('warn'),
    error: log('error'),
    dir: (value: unknown, options?: { depth?: number | null }) =>
      write('log', show(value, { depth: options?.depth === null ? Infinity : (options?.depth ?? 2) })),
    dirxml: log('log'),
    assert: (condition?: unknown, ...args: unknown[]) => {
      if (condition) return;
      write('error', args.length === 0 ? text('Assertion failed') : concat('Assertion failed: ', format(args, show)));
    },
    trace: (...args: unknown[]) => {
      const label = args.length === 0 ? text('Trace') : concat('Trace: ', format(args, show));
      write('log', concat(label, sink.trace()));
    },
    table: (data?: unknown, columns?: string[]) =>
      write('log', formatTable(data, columns, (value) => show(value, { depth: 0 })) ?? format([data], show)),
    group: (...args: unknown[]) => {
      if (args.length > 0) write('log', format(args, show));
      indent += '  ';
    },
    groupCollapsed: (...args: unknown[]) => {
      if (args.length > 0) write('log', format(args, show));
      indent += '  ';
    },
    groupEnd: () => {
      indent = indent.slice(2);
    },
    time: (label = 'default') => {
      timers.set(String(label), performance.now());
    },
    timeLog: (label = 'default', ...args: unknown[]) => {
      const message = elapsed(String(label));
      if (message) write('log', args.length === 0 ? message : concat(message, ' ', format(args, show)));
    },
    timeEnd: (label = 'default') => {
      const message = elapsed(String(label));
      if (message) write('log', message);
      timers.delete(String(label));
    },
    count: (label = 'default') => {
      const count = (counts.get(String(label)) ?? 0) + 1;
      counts.set(String(label), count);
      write('log', text(`${label}: ${count}`));
    },
    countReset: (label = 'default') => {
      counts.delete(String(label));
    },
    clear: () => {
      indent = '';
      sink.clear();
    },
  } as unknown as Console;
}

type Show = (value: unknown, options?: Partial<InspectOptions>) => Styled;

/** Joins arguments like `console.log` does, including `%s`, `%d` and friends. */
export function format(args: unknown[], show: Show): Styled {
  const parts: Styled[] = [];
  let rest = args;
  if (typeof args[0] === 'string' && args.length > 1 && args[0].includes('%')) {
    const [message, used] = substitute(args[0], args.slice(1), show);
    parts.push(message);
    rest = args.slice(1 + used);
  }
  for (const value of rest) parts.push(typeof value === 'string' ? text(value) : show(value));
  return parts.reduce((all, part, index) => (index === 0 ? part : concat(all, ' ', part)), text(''));
}

function substitute(template: string, values: unknown[], show: Show): [Styled, number] {
  let used = 0;
  let result = text('');
  let last = 0;
  for (const match of template.matchAll(/%([sdifjoOc%])/g)) {
    const kind = match[1]!;
    if (kind !== '%' && used >= values.length) continue;
    result = concat(result, template.slice(last, match.index));
    last = match.index + 2;
    if (kind === '%') result = concat(result, '%');
    else result = concat(result, convert(kind, values[used++], show));
  }
  return [concat(result, template.slice(last)), used];
}

function convert(kind: string, value: unknown, show: Show): Styled {
  switch (kind) {
    case 's':
      return typeof value === 'string' ? text(value) : show(value, { depth: 0 });
    case 'd':
    case 'i':
    case 'f': {
      if (typeof value === 'bigint') return paint('number', `${value}n`);
      if (typeof value === 'symbol' || (typeof value === 'object' && value !== null)) return paint('number', 'NaN');
      const parse = kind === 'i' ? Number.parseInt : kind === 'f' ? Number.parseFloat : Number;
      return paint('number', String(parse(value as string)));
    }
    case 'j':
      try {
        return text(JSON.stringify(value) ?? 'undefined');
      } catch {
        return text('[Circular]');
      }
    case 'c':
      return text(''); // CSS has no meaning here, and printing it would be noise.
    default:
      return show(value, kind === 'o' ? { depth: 4 } : undefined);
  }
}

const MAX_ROWS = 1000;

/** Null when there is nothing tabular about the value. */
export function formatTable(data: unknown, wanted: string[] | undefined, show: (value: unknown) => Styled): Styled | null {
  if (typeof data !== 'object' || data === null) return null;
  const indexTitle = data instanceof Map || data instanceof Set ? '(iteration index)' : '(index)';
  const rows: [string, unknown][] =
    data instanceof Map
      ? [...data].map(([key, value], index) => [String(index), { Key: key, Values: value }])
      : data instanceof Set
        ? [...data].map((value, index) => [String(index), value])
        : Object.entries(data);
  if (rows.length === 0) return null;

  const shown = rows.slice(0, MAX_ROWS);
  const columns: string[] = wanted ? [...wanted] : [];
  let hasValues = false;
  for (const [, row] of shown) {
    if (typeof row !== 'object' || row === null) hasValues = true;
    else if (!wanted) for (const key of Object.keys(row)) if (!columns.includes(key)) columns.push(key);
  }
  const head = [indexTitle, ...columns, ...(hasValues ? ['Values'] : [])].map((title) => text(title));
  const body = shown.map(([index, row]) => {
    const isObject = typeof row === 'object' && row !== null;
    const cells = columns.map((column) =>
      isObject && Object.hasOwn(row, column) ? show((row as Record<string, unknown>)[column]) : text(''),
    );
    return [text(index), ...cells, ...(hasValues ? [isObject ? text('') : show(row)] : [])];
  });
  const table = drawTable(head, body);
  const hidden = rows.length - shown.length;
  return hidden > 0 ? concat(table, `\n... ${hidden} more rows`) : table;
}

function drawTable(head: Styled[], body: Styled[][]): Styled {
  const clean = (cell: Styled): Styled => mapText(cell, (value) => value.replaceAll('\n', ' '));
  const rows = [head, ...body.map((row) => row.map(clean))];
  const widths = head.map((_, column) => Math.max(...rows.map((row) => row[column]!.plain.length)));
  const rule = (left: string, middle: string, right: string): string =>
    left + widths.map((width) => '─'.repeat(width + 2)).join(middle) + right;
  const line = (row: Styled[]): Styled =>
    concat('│ ', ...row.flatMap((cell, column) => [
      pad(cell, widths[column]!, 'end'), column === row.length - 1 ? ' │' : ' │ ',
    ]));
  return concat(
    `${rule('┌', '┬', '┐')}\n`, line(rows[0]!), `\n${rule('├', '┼', '┤')}\n`,
    ...rows.slice(1).flatMap((row) => [line(row), '\n']),
    rule('└', '┴', '┘'),
  );
}

export function formatDuration(ms: number): string {
  if (ms >= 60_000) {
    const seconds = ((ms % 60_000) / 1000).toFixed(3).padStart(6, '0');
    return `${Math.floor(ms / 60_000)}:${seconds} (m:ss.mmm)`;
  }
  return ms >= 1000 ? `${(ms / 1000).toFixed(3)}s` : `${Number(ms.toPrecision(ms >= 100 ? 6 : 4))}ms`;
}
