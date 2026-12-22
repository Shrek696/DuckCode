/** Finds out where in a statement an SQLite error happened. SQLite only says what. */

export interface Token {
  text: string;
  start: number;
  end: number;
}

const TOKEN = new RegExp(
  [
    String.raw`(?<blank>\s+|--[^\n]*|/\*[\s\S]*?(?:\*/|$))`,
    // Text and quoted names. \x60 is the backtick.
    String.raw`'(?:[^']|'')*'?|"(?:[^"]|"")*"?|\x60(?:[^\x60]|\x60\x60)*\x60?|\[[^\]]*\]?`,
    String.raw`[\p{L}_\u0080-\uffff][\p{L}\p{N}_$\u0080-\uffff]*`,
    String.raw`(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?\w*`,
    String.raw`->>?|\|\||<=|>=|<>|!=|==|<<|>>|[\s\S]`,
  ].join('|'),
  'gu',
);

/** Everything SQLite looks at, so without spaces and comments. */
export function tokenize(sql: string): Token[] {
  const tokens: Token[] = [];
  for (const match of sql.matchAll(TOKEN)) {
    if (match.groups!.blank === undefined) tokens.push({ text: match[0], start: match.index, end: match.index + match[0].length });
  }
  return tokens;
}

export function firstToken(sql: string): Token {
  return tokenize(sql)[0] ?? { text: '', start: 0, end: 0 };
}

/**
 * The token an error is about. `prepare` compiles a piece of SQL and returns the
 * error, or null when there is none.
 */
export function locate(statement: string, message: string, prepare: (sql: string) => string | null): Token {
  const tokens = tokenize(statement);
  if (tokens.length === 0) return firstToken(statement);
  if (message.startsWith('incomplete input')) return tokens.at(-1)!;
  if (/^near "|^unrecognized token/.test(message)) return firstOffender(statement, tokens, prepare);
  const name = nameIn(message);
  return (name !== null && findName(tokens, name)) || tokens[0]!;
}

/**
 * The parser gives up at the first token it can't use. A statement cut off
 * before it is merely incomplete, so the token can be found by bisection.
 */
function firstOffender(statement: string, tokens: Token[], prepare: (sql: string) => string | null): Token {
  let low = 0;
  let high = tokens.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    const error = prepare(statement.slice(0, tokens[middle]!.end));
    if (error !== null && /^near "|^unrecognized token/.test(error)) high = middle;
    else low = middle + 1;
  }
  return tokens[low]!;
}

function nameIn(message: string): string | null {
  const patterns = [
    /^no such [\w ]+?: (.+?)(?: - should this be .*)?$/,
    /^ambiguous column name: (.+)$/,
    /has no column named (.+)$/,
    /^(?:table|view|index|trigger|there is already an? \w+ named) (.+?)(?: already exists| has \d+ columns.*)?$/,
    /^duplicate column name: (.+)$/,
    /^wrong number of arguments to function (.+?)\(\)$/,
  ];
  for (const pattern of patterns) {
    const name = pattern.exec(message)?.[1];
    if (name) return name;
  }
  return null;
}

/** Names may be quoted in the statement and qualified in the message. */
function findName(tokens: Token[], name: string): Token | null {
  const same = (token: Token, wanted: string): boolean => plain(token.text).toLowerCase() === plain(wanted).toLowerCase();
  const whole = tokens.find((token) => same(token, name));
  if (whole) return whole;
  const parts = name.split('.');
  if (parts.length === 1) return null;
  for (let i = 0; i < tokens.length; i++) {
    // "t.name" are three tokens: t, a dot and name.
    const matches = parts.every((part, n) => tokens[i + 2 * n] && same(tokens[i + 2 * n]!, part));
    if (matches) return { ...tokens[i]!, end: tokens[i + 2 * (parts.length - 1)]!.end };
  }
  return findName(tokens, parts.at(-1)!);
}

function plain(name: string): string {
  return /^["`[]/.test(name) ? name.slice(1, -1) : name;
}

/** Things that work in other databases, by the token SQLite stumbles over. */
const ELSEWHERE: Record<string, string> = {
  '.': 'Commands that start with a dot belong to the sqlite3 program. To list tables, use SELECT name FROM sqlite_schema.',
  SHOW: 'SQLite has no SHOW. To list tables, use SELECT name FROM sqlite_schema.',
  DESCRIBE: 'SQLite has no DESCRIBE. Use PRAGMA table_info(name).',
  DESC: 'SQLite has no DESC for tables. Use PRAGMA table_info(name).',
  USE: 'SQLite has no USE. The project’s settings decide which database file is open.',
  DATABASE: 'In SQLite every file is one database. Choose the file in the project’s settings.',
  TRUNCATE: 'SQLite has no TRUNCATE. Use DELETE FROM name.',
  AUTO_INCREMENT: 'SQLite spells it AUTOINCREMENT, and only after INTEGER PRIMARY KEY.',
  IDENTITY: 'SQLite numbers rows by itself when a column is INTEGER PRIMARY KEY.',
  TOP: 'SQLite has no TOP. Put LIMIT at the end of the query.',
  ENGINE: 'SQLite has no storage engines. Leave this part out.',
};

export function hintFor(token: Token, message: string): string | null {
  return message.startsWith('near "') ? (ELSEWHERE[token.text.toUpperCase()] ?? null) : null;
}

export function positionOf(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, offset);
  const lineStart = before.lastIndexOf('\n') + 1;
  return { line: before.split('\n').length, column: offset - lineStart + 1 };
}
