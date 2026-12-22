import { concat, join, pad, paint, text, type Styled } from './styled';

/**
 * Shows any JavaScript value the way developers know it from Node.js: nested up
 * to a depth, on one line when it fits, with class names, circular references
 * and accessors marked. The layout rules follow Node's `util.inspect`.
 *
 * It never calls getters or `toString` methods of the value, and it is bounded
 * in every direction: depth, items, string length and total size.
 */
export interface InspectOptions {
  /** Levels below the top one that are expanded. */
  depth: number;
  /** Items shown per array, map or set, and properties per object. */
  maxItems: number;
  maxStringLength: number;
  /** Rough cap for the whole result. */
  maxChars: number;
  breakLength: number;
  /** Renders an error with its stack, so the caller can map source locations. */
  renderError: (error: Error) => string;
}

export const INSPECT_DEFAULTS: InspectOptions = {
  depth: 2,
  maxItems: 100,
  maxStringLength: 10_000,
  maxChars: 200_000,
  breakLength: 80,
  renderError: (error) => error.stack ?? `${error.name}: ${error.message}`,
};

interface Context extends InspectOptions {
  /** Objects between the root and the current value, to spot cycles. */
  path: object[];
  circular: Map<object, number>;
  indentation: number;
  /** Depth of the object formatted last. Decides what is kept on one line. */
  lastDepth: number;
  spent: number;
}

/** How many levels of nesting may share a line. */
const COMPACT_LEVELS = 3;
const IDENTIFIER = /^[a-zA-Z_][a-zA-Z_0-9]*$/;

export function inspect(value: unknown, options: Partial<InspectOptions> = {}): Styled {
  const context: Context = {
    ...INSPECT_DEFAULTS,
    ...options,
    path: [],
    circular: new Map(),
    indentation: 0,
    lastDepth: 0,
    spent: 0,
  };
  return formatValue(context, value, 0);
}

function formatValue(ctx: Context, value: unknown, depth: number): Styled {
  if (typeof value !== 'function' && (typeof value !== 'object' || value === null)) {
    const result = formatPrimitive(ctx, value);
    ctx.spent += result.plain.length;
    return result;
  }
  if (ctx.path.includes(value)) {
    let index = ctx.circular.get(value);
    if (index === undefined) {
      index = ctx.circular.size + 1;
      ctx.circular.set(value, index);
    }
    return paint('special', `[Circular *${index}]`);
  }
  try {
    return formatObject(ctx, value, depth);
  } catch {
    // Proxies and exotic host objects may throw from any trap.
    return paint('special', '[Object that can’t be inspected]');
  }
}

function formatPrimitive(ctx: Context, value: unknown): Styled {
  switch (typeof value) {
    case 'string': {
      const rest = value.length - ctx.maxStringLength;
      const shown = rest > 0 ? value.slice(0, ctx.maxStringLength) : value;
      const more = rest > 0 ? `... ${rest} more character${rest === 1 ? '' : 's'}` : '';
      return concat(paint('string', quote(shown)), more);
    }
    case 'number':
      return paint('number', Object.is(value, -0) ? '-0' : `${value}`);
    case 'bigint':
      return paint('bigint', `${value}n`);
    case 'boolean':
      return paint('boolean', `${value}`);
    case 'symbol':
      return paint('symbol', value.toString());
    case 'undefined':
      return paint('undefined', 'undefined');
    default:
      return paint('null', 'null');
  }
}

/** Single quotes, unless another kind avoids escaping. */
export function quote(value: string): string {
  let mark = "'";
  if (value.includes("'")) {
    if (!value.includes('"')) mark = '"';
    else if (!value.includes('`') && !value.includes('${')) mark = '`';
  }
  const escaped = value.replace(/[\u0000-\u001f\u007f-\u009f\\]/g, (char) => {
    const known: Record<string, string> = { '\n': '\\n', '\r': '\\r', '\t': '\\t', '\b': '\\b', '\f': '\\f', '\v': '\\v', '\\': '\\\\' };
    return known[char] ?? `\\x${char.charCodeAt(0).toString(16).padStart(2, '0').toUpperCase()}`;
  });
  return mark + (mark === "'" ? escaped.replace(/'/g, "\\'") : escaped) + mark;
}

interface Shape {
  /** Text in front of the braces: a function, a date, an error. */
  base: Styled;
  open: string;
  close: string;
  entries: (ctx: Context, depth: number) => Styled[];
  keys: PropertyKey[];
  /** Arrays put many short entries in columns. */
  columns?: ArrayLike<unknown>;
  /** What to show when there is nothing inside. */
  empty: Styled;
}

const none = (): Styled[] => [];
const nothing = text('');

function formatObject(ctx: Context, value: object, depth: number): Styled {
  const name = constructorName(value);
  const shape = shapeOf(ctx, value, name);
  if (shape.entries === none && shape.keys.length === 0) return shape.empty;
  if (depth > ctx.depth) {
    return paint('special', `[${prefix(name, tagOf(value, name), Array.isArray(value) ? 'Array' : 'Object').trim()}]`);
  }

  ctx.path.push(value);
  ctx.lastDepth = depth;
  let entries: Styled[];
  try {
    entries = shape.entries(ctx, depth);
    const shown = shape.keys.slice(0, ctx.maxItems);
    for (const key of shown) {
      if (ctx.spent > ctx.maxChars) break;
      entries.push(formatProperty(ctx, value, key, depth));
    }
    const hidden = shape.keys.length - shown.length;
    if (hidden > 0) entries.push(text(`... ${hidden} more propert${hidden === 1 ? 'y' : 'ies'}`));
    if (ctx.spent > ctx.maxChars) entries.push(text('... output shortened'));
  } finally {
    ctx.path.pop();
  }

  let { base, open } = shape;
  const reference = ctx.circular.get(value);
  if (reference !== undefined) {
    const mark = paint('special', `<ref *${reference}>`);
    if (base.plain === '') return layout(ctx, { ...shape, open: '' }, entries, depth, concat(mark, ' ', open));
    base = concat(mark, ' ', base);
  }
  return layout(ctx, { ...shape, base }, entries, depth, text(open));
}

function layout(ctx: Context, shape: Shape, entries: Styled[], depth: number, open: Styled): Styled {
  const lead = shape.base.plain === '' ? open : concat(shape.base, ' ', open);
  let output = entries;
  if (shape.columns && entries.length > 6) output = inColumns(ctx, entries, shape.columns);

  if (ctx.lastDepth - depth < COMPACT_LEVELS && output.length === entries.length) {
    const start = output.length + ctx.indentation + open.plain.length + shape.base.plain.length + 10;
    const total = output.reduce((sum, entry) => sum + entry.plain.length, output.length + start);
    const oneLine = total <= ctx.breakLength && !shape.base.plain.includes('\n');
    if (oneLine && !output.some((entry) => entry.plain.includes('\n'))) {
      return concat(lead, ' ', join(output, ', '), ' ', shape.close);
    }
  }
  const indent = `\n${' '.repeat(ctx.indentation)}`;
  return concat(lead, `${indent}  `, join(output, `,${indent}  `), indent, shape.close);
}

function shapeOf(ctx: Context, value: object, name: string | null): Shape {
  const tag = tagOf(value, name);
  const braces = (fallback: string, size = ''): Pick<Shape, 'open' | 'close' | 'base' | 'empty'> => {
    const plainObject = name === 'Object' && tag === '' && fallback === 'Object';
    const lead = plainObject ? '' : prefix(name, tag, fallback, size);
    return { base: nothing, open: `${lead}{`, close: '}', empty: text(`${lead}{}`) };
  };
  const withBase = (base: Styled): Shape => ({
    base, open: '{', close: '}', entries: none, keys: ownKeys(value), empty: base,
  });

  if (Array.isArray(value)) {
    const lead = name === 'Array' && tag === '' ? '' : prefix(name, tag, 'Array', `(${value.length})`);
    return {
      base: nothing, open: `${lead}[`, close: ']', empty: text(`${lead}[]`),
      entries: value.length === 0 ? none : (c, depth) => arrayEntries(c, value, depth),
      keys: value.length > 10_000 ? [] : ownKeys(value).filter((key) => !isIndex(key)),
      columns: value,
    };
  }
  if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
    const items = value as unknown as ArrayLike<number | bigint>;
    const lead = prefix(name, tag, 'TypedArray', `(${items.length})`);
    return {
      base: nothing, open: `${lead}[`, close: ']', empty: text(`${lead}[]`),
      entries: items.length === 0 ? none : (c, depth) => arrayEntries(c, items, depth),
      keys: [], columns: items,
    };
  }
  if (value instanceof Map) {
    return {
      ...braces('Map', `(${value.size})`), keys: ownKeys(value),
      entries: value.size === 0 ? none : (c, depth) =>
        limited(c, value.size, value.entries(), ([key, item]) =>
          concat(nested(c, key, depth), ' => ', nested(c, item, depth))),
    };
  }
  if (value instanceof Set) {
    return {
      ...braces('Set', `(${value.size})`), keys: ownKeys(value),
      entries: value.size === 0 ? none : (c, depth) =>
        limited(c, value.size, value.values(), (item) => nested(c, item, depth)),
    };
  }
  if (typeof value === 'function') return withBase(paint('special', functionBase(value as () => void, name, tag)));
  if (value instanceof RegExp) return withBase(paint('regexp', RegExp.prototype.toString.call(value)));
  if (value instanceof Date) {
    const time = Date.prototype.getTime.call(value);
    return withBase(paint('date', Number.isNaN(time) ? 'Invalid Date' : new Date(time).toISOString()));
  }
  if (value instanceof Error) return errorShape(ctx, value);
  if (value instanceof ArrayBuffer) {
    return { ...braces('ArrayBuffer'), keys: ownKeys(value), entries: () => bufferEntries(value) };
  }
  if (value instanceof DataView) {
    return {
      ...braces('DataView'), keys: ownKeys(value),
      entries: (c, depth) =>
        (['byteLength', 'byteOffset', 'buffer'] as const).map((key) => concat(paint('string', `[${key}]`), ': ', nested(c, value[key], depth))),
    };
  }
  if (value instanceof WeakMap || value instanceof WeakSet) {
    return {
      ...braces(value instanceof WeakMap ? 'WeakMap' : 'WeakSet'), keys: ownKeys(value),
      entries: () => [paint('special', '<items unknown>')],
    };
  }
  const primitive = boxedPrimitive(value);
  if (primitive) {
    const { type, value: inner } = primitive;
    const shape = withBase(paint(primitive.style, `[${type}: ${formatPrimitive(ctx, inner).plain}]`));
    // The characters of a String object are not properties worth listing.
    return type === 'String' ? { ...shape, keys: shape.keys.filter((key) => !isIndex(key)) } : shape;
  }
  if (tag === 'Module' && name === null) {
    return { base: nothing, open: '[Module: null prototype] {', close: '}', entries: none, keys: ownKeys(value), empty: text('[Module: null prototype] {}') };
  }
  return { ...braces('Object'), entries: none, keys: ownKeys(value) };
}

function errorShape(ctx: Context, error: Error): Shape {
  const rendered = ctx.renderError(error);
  const body = rendered.includes('\n') ? rendered : `[${rendered}]`;
  const indented = ctx.indentation === 0 ? body : body.replaceAll('\n', `\n${' '.repeat(ctx.indentation)}`);
  const keys = ownKeys(error).filter((key) => key !== 'stack' && key !== 'message');
  // `cause` and `errors` are not enumerable, but they are what you look for.
  for (const key of ['cause', 'errors']) {
    if (Object.hasOwn(error, key) && !keys.includes(key)) keys.push(key);
  }
  return { base: text(indented), open: '{', close: '}', entries: none, keys, empty: text(indented) };
}

function arrayEntries(ctx: Context, items: ArrayLike<unknown>, depth: number): Styled[] {
  const output: Styled[] = [];
  let index = 0;
  while (index < items.length && output.length < ctx.maxItems && ctx.spent <= ctx.maxChars) {
    if (index in items) {
      output.push(formatElement(ctx, items, index, depth));
      index++;
      continue;
    }
    let holes = 1;
    while (index + holes < items.length && !(index + holes in items)) holes++;
    output.push(paint('undefined', `<${holes} empty item${holes === 1 ? '' : 's'}>`));
    index += holes;
  }
  const rest = items.length - index;
  if (rest > 0) output.push(text(`... ${rest} more item${rest === 1 ? '' : 's'}`));
  return output;
}

function formatElement(ctx: Context, items: ArrayLike<unknown>, index: number, depth: number): Styled {
  const descriptor = Object.getOwnPropertyDescriptor(items, index);
  return descriptor && (descriptor.get || descriptor.set)
    ? accessor(descriptor)
    : nested(ctx, items[index], depth);
}

function limited<T>(ctx: Context, size: number, items: Iterable<T>, format: (item: T) => Styled): Styled[] {
  const output: Styled[] = [];
  for (const item of items) {
    if (output.length === ctx.maxItems || ctx.spent > ctx.maxChars) break;
    output.push(format(item));
  }
  const rest = size - output.length;
  if (rest > 0) output.push(text(`... ${rest} more item${rest === 1 ? '' : 's'}`));
  return output;
}

function bufferEntries(buffer: ArrayBuffer): Styled[] {
  const shown = new Uint8Array(buffer, 0, Math.min(50, buffer.byteLength));
  const hex = Array.from(shown, (byte) => byte.toString(16).padStart(2, '0')).join(' ');
  const rest = buffer.byteLength - shown.length;
  const more = rest > 0 ? ` ... ${rest} more byte${rest === 1 ? '' : 's'}` : '';
  return [
    concat(paint('special', '[Uint8Contents]'), `: <${hex}${more}>`),
    concat(paint('string', '[byteLength]'), ': ', paint('number', String(buffer.byteLength))),
  ];
}

function nested(ctx: Context, value: unknown, depth: number): Styled {
  ctx.indentation += 2;
  try {
    return formatValue(ctx, value, depth + 1);
  } finally {
    ctx.indentation -= 2;
  }
}

function formatProperty(ctx: Context, object: object, key: PropertyKey, depth: number): Styled {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  const value = !descriptor || 'value' in descriptor
    ? nested(ctx, descriptor ? descriptor.value : undefined, depth)
    : accessor(descriptor);
  let label: Styled;
  if (typeof key === 'symbol') label = paint('symbol', key.toString());
  else if (descriptor && !descriptor.enumerable) label = paint('string', `[${String(key)}]`);
  else if (IDENTIFIER.test(String(key))) label = text(String(key));
  else label = paint('string', quote(String(key)));
  ctx.spent += label.plain.length;
  return concat(label, ': ', value);
}

function accessor(descriptor: PropertyDescriptor): Styled {
  if (descriptor.get) return paint('special', descriptor.set ? '[Getter/Setter]' : '[Getter]');
  return paint('special', '[Setter]');
}

/** Arranges many short entries in aligned columns, close to a square. */
function inColumns(ctx: Context, entries: Styled[], items: ArrayLike<unknown>): Styled[] {
  const last = entries.at(-1)!;
  const hasRest = last.plain.startsWith('... ') && last.plain.includes(' more item');
  const cells = hasRest ? entries.slice(0, -1) : entries;
  const gap = 2;
  const longest = Math.max(...cells.map((cell) => cell.plain.length));
  const total = cells.reduce((sum, cell) => sum + cell.plain.length + gap, 0);
  const widest = longest + gap;
  // At least three entries have to fit, and one long entry among short ones
  // would only tear holes into the grid.
  if (widest * 3 + ctx.indentation >= ctx.breakLength) return entries;
  if (total / widest <= 5 && longest > 6) return entries;
  if (cells.some((cell) => cell.plain.includes('\n'))) return entries;

  const bias = Math.sqrt(widest - total / entries.length);
  const width = Math.max(widest - 3 - bias, 1);
  const columns = Math.min(
    Math.round(Math.sqrt(2.5 * width * cells.length) / width),
    Math.floor((ctx.breakLength - ctx.indentation) / widest),
    COMPACT_LEVELS * 4,
    15,
  );
  if (columns <= 1) return entries;

  const widths = Array.from({ length: columns }, (_, column) => {
    let max = 0;
    for (let i = column; i < cells.length; i += columns) max = Math.max(max, cells[i]!.plain.length);
    return max;
  });
  const numeric = cells.every((_, i) => typeof items[i] === 'number' || typeof items[i] === 'bigint');
  const rows: Styled[] = [];
  for (let i = 0; i < cells.length; i += columns) {
    const row = cells.slice(i, i + columns);
    rows.push(
      concat(
        ...row.map((cell, column) => {
          const isLast = column === row.length - 1;
          const entry = isLast ? cell : concat(cell, ', ');
          const target = widths[column]! + (isLast ? 0 : gap);
          if (numeric) return pad(entry, target, 'start');
          return isLast ? entry : pad(entry, target, 'end');
        }),
      ),
    );
  }
  return hasRest ? [...rows, last] : rows;
}

function ownKeys(value: object): PropertyKey[] {
  const symbols = Object.getOwnPropertySymbols(value).filter((key) =>
    Object.prototype.propertyIsEnumerable.call(value, key),
  );
  return [...Object.keys(value), ...symbols];
}

function isIndex(key: PropertyKey): boolean {
  return typeof key === 'string' && /^(0|[1-9]\d{0,9})$/.test(key);
}

function constructorName(value: object): string | null {
  for (let object: object | null = value; object; object = Object.getPrototypeOf(object) as object | null) {
    const constructor: unknown = Object.getOwnPropertyDescriptor(object, 'constructor')?.value;
    if (typeof constructor === 'function' && constructor.name !== '' && isInstance(value, constructor)) {
      return String(constructor.name);
    }
  }
  return null;
}

function isInstance(value: object, constructor: unknown): boolean {
  try {
    return value instanceof (constructor as new () => object);
  } catch {
    return false;
  }
}

function tagOf(value: object, name: string | null): string {
  let tag: unknown;
  for (let object: object | null = value; object; object = Object.getPrototypeOf(object) as object | null) {
    const descriptor = Object.getOwnPropertyDescriptor(object, Symbol.toStringTag);
    if (!descriptor) continue;
    // An own, enumerable tag is listed as a property anyway. Getters aren't called.
    if (object !== value || !descriptor.enumerable) tag = descriptor.value;
    break;
  }
  return typeof tag === 'string' && tag !== '' && tag !== name ? tag : '';
}

function prefix(name: string | null, tag: string, fallback: string, size = ''): string {
  const suffix = tag === '' || (name === null && tag === fallback) ? '' : `[${tag}] `;
  return name === null ? `[${fallback}${size}: null prototype] ${suffix}` : `${name}${size} ${suffix}`;
}

function functionBase(value: () => void, name: string | null, tag: string): string {
  const source = Function.prototype.toString.call(value);
  const ownName = Object.getOwnPropertyDescriptor(value, 'name')?.value as unknown;
  const label = typeof ownName === 'string' && ownName !== '' ? ownName : '';
  if (source.startsWith('class') && source.endsWith('}')) {
    const parent = Object.getPrototypeOf(value) as { name?: unknown } | null;
    const parentName = typeof parent?.name === 'string' && parent.name !== '' ? ` extends ${parent.name}` : '';
    return `[class ${label || '(anonymous)'}${parentName}]`;
  }
  const kind = tag || (name && /Function$/.test(name) ? name : 'Function');
  return `[${kind}${label ? `: ${label}` : ' (anonymous)'}]`;
}

const BOXES = [
  ['Number', 'number', Number.prototype.valueOf],
  ['String', 'string', String.prototype.valueOf],
  ['Boolean', 'boolean', Boolean.prototype.valueOf],
  ['BigInt', 'bigint', BigInt.prototype.valueOf],
  ['Symbol', 'symbol', Symbol.prototype.valueOf],
] as const;

function boxedPrimitive(value: object) {
  for (const [type, style, valueOf] of BOXES) {
    try {
      return { type, style, value: Reflect.apply(valueOf, value, []) as unknown };
    } catch {
      // Not a box of this kind.
    }
  }
  return null;
}
