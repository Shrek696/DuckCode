import { stripAnsi } from '../filter';
import { charProperties, textWidth } from '../unicode';
import type { LineEditor } from './editor';
import { quiet } from './paint';
import type { Screen } from './screen';

/** Shown in front of the second line and all that follow. */
const CONTINUATION = quiet('┆ ');
const CONTINUATION_WIDTH = 2;

interface Row {
  text: string;
  /** The row goes on because it was full, not because of a line break. */
  wrapped: boolean;
}

interface Layout {
  rows: Row[];
  cursor: { row: number; column: number };
  end: { row: number; column: number };
}

/** Works out where every character ends up, exactly as the terminal will place it. */
export function layOut(prompt: string, text: string, cursor: number, start: number, columns: number): Layout {
  const rows: Row[] = [{ text: prompt, wrapped: false }];
  let column = start + textWidth(stripAnsi(prompt));
  while (column > columns) column -= columns;
  let position = { row: 0, column };
  let properties = 0;
  let at = 0;
  for (const char of text) {
    if (at === cursor) position = { row: rows.length - 1, column };
    at += char.length;
    if (char === '\n') {
      rows.push({ text: CONTINUATION, wrapped: false });
      column = CONTINUATION_WIDTH;
      properties = 0;
      continue;
    }
    // Tabs would jump to positions that depend on the prompt.
    const shown = char === '\t' ? '  ' : char;
    const before = properties;
    properties = charProperties(shown.codePointAt(0)!, before);
    const joined = (properties & 1) === 1;
    const width = shown.length === 2 && char === '\t' ? 2 : ((properties >> 1) & 3) - (joined ? (before >> 1) & 3 : 0);
    if (column + width > columns) {
      rows.push({ text: '', wrapped: true });
      column = 0;
    }
    rows.at(-1)!.text += shown;
    column += width;
  }
  if (cursor >= text.length) position = { row: rows.length - 1, column };
  // A full row leaves the cursor hanging behind its last cell. It belongs to the next one.
  const end = { row: rows.length - 1, column };
  if (column === columns) {
    rows.push({ text: '', wrapped: true });
    end.row++;
    end.column = 0;
  }
  if (position.column === columns) position = { row: position.row + 1, column: 0 };
  return { rows, cursor: position, end };
}

/** Shows a line editor on the screen and keeps it up to date. */
export class InputLine {
  readonly editor: LineEditor;
  readonly #screen: Screen;
  #prompt = '';
  /** Column the input starts in, for programs that ask on the same line. */
  #start = 0;
  #cursorRow = 0;
  #visible = false;

  constructor(screen: Screen, editor: LineEditor) {
    this.#screen = screen;
    this.editor = editor;
  }

  get visible(): boolean {
    return this.#visible;
  }

  /** Begins at the cursor, which has to be in the given column. */
  show(prompt = '', column = 0): void {
    this.#prompt = prompt;
    this.#start = column;
    this.#cursorRow = 0;
    this.#visible = true;
    this.#screen.write(this.#draw());
  }

  update(): void {
    if (this.#visible) this.#screen.write(this.#erase() + this.#draw());
  }

  /** Takes the input off the screen. The cursor is back where it was before `show`. */
  hide(): void {
    if (!this.#visible) return;
    this.#screen.write(this.#erase());
    this.#visible = false;
  }

  /** Leaves the input on the screen for good and goes to the next line. */
  finish(suffix = ''): void {
    if (!this.#visible) return;
    const { editor } = this;
    const { rows, end } = this.#layOut(editor.text.length);
    this.#screen.write(`${this.#erase()}${print(rows)}${suffix}${end.column === 0 && end.row > 0 && suffix === '' ? '' : '\r\n'}`);
    this.#visible = false;
  }

  #layOut(cursor: number): Layout {
    const { search, text } = this.editor;
    const prompt = search
      ? `${quiet(search.found ? 'search ' : 'nothing found for ')}${search.query}${quiet(' ❯ ')}`
      : this.#prompt;
    return layOut(prompt, text, cursor, this.#start, this.#screen.columns);
  }

  #draw(): string {
    const { rows, cursor, end } = this.#layOut(this.editor.cursor);
    // Rows that scroll out of the screen can't be changed any more, so only as many as fit are shown.
    const room = Math.max(1, this.#screen.rows - 1);
    const first = Math.max(0, Math.min(cursor.row - Math.floor(room / 2), rows.length - room));
    const shown = rows.slice(first, first + room);
    const last = first + shown.length - 1;
    const endsAt = last === end.row ? end : { row: last, column: this.#screen.columns };
    this.#cursorRow = cursor.row - first;
    return `${print(shown)}${move(endsAt.row - cursor.row, cursor.column)}`;
  }

  #erase(): string {
    return `${move(this.#cursorRow, this.#start)}\u001b[J`;
  }
}

function print(rows: Row[]): string {
  return rows
    .map((row, index) => {
      if (index === 0) return row.text;
      if (!row.wrapped) return `\r\n${row.text}`;
      // The terminal wraps by itself when the next character comes. An empty row needs one.
      return row.text === '' ? ' \r' : row.text;
    })
    .join('');
}

/** Up some rows, then to a column. */
function move(up: number, column: number): string {
  return `${up > 0 ? `\u001b[${up}A` : ''}\r${column > 0 ? `\u001b[${column}C` : ''}`;
}
