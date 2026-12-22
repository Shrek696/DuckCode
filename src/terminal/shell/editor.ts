import { graphemes } from '../unicode';
import type { History } from './history';
import type { Input } from './keys';

/** What the shell has to do after a key. */
export type EditorAction = 'none' | 'changed' | 'submit' | 'cancel' | 'end' | 'complete' | 'clear';

/** Letters and digits in any alphabet, and what holds names together. */
const WORD = /[\p{L}\p{N}_]/u;

/**
 * One line of input, or several after a paste. Holds the text and the cursor and
 * knows nothing about the screen.
 */
export class LineEditor {
  text = '';
  /** Between two characters as people see them, counted in UTF-16 units. */
  cursor = 0;
  /** Set while the history is searched with Ctrl+R. */
  search: { query: string; found: boolean } | null = null;

  readonly #history: History | null;
  /** Position in the history while going through it, and the line that was left for it. */
  #position: number | null = null;
  #draft = '';
  #killed = '';
  #beforeSearch = '';

  constructor(history: History | null) {
    this.#history = history;
  }

  replace(text: string, cursor = text.length): void {
    this.text = text;
    this.cursor = cursor;
  }

  /** Empties the line and forgets where in the history it came from. */
  reset(): void {
    this.replace('');
    this.search = null;
    this.#position = null;
  }

  insert(text: string): void {
    this.text = this.text.slice(0, this.cursor) + text + this.text.slice(this.cursor);
    this.cursor += text.length;
    this.#position = null;
  }

  handle(input: Input): EditorAction {
    if (this.search) return this.#searchKey(input);
    if (input.type !== 'key') {
      // The last line break of a paste would only be in the way: Enter is still to come.
      this.insert(input.type === 'paste' ? input.text.replace(/\n+$/, '') : input.text);
      return 'changed';
    }
    return this.#key(input.key);
  }

  #key(key: string): EditorAction {
    const { text, cursor } = this;
    switch (key) {
      case 'enter':
        return 'submit';
      case 'tab':
        return 'complete';
      case 'ctrl+c':
        return 'cancel';
      case 'ctrl+l':
        return 'clear';
      case 'ctrl+d':
        return text === '' ? 'end' : this.#cut(cursor, this.#next());
      case 'left':
        return this.#move(this.#previous());
      case 'right':
        return this.#move(this.#next());
      case 'home':
      case 'ctrl+a':
        return this.#move(this.#lineStart());
      case 'end':
      case 'ctrl+e':
        return this.#move(this.#lineEnd());
      case 'ctrl+left':
      case 'alt+left':
      case 'alt+b':
        return this.#move(this.#wordStart());
      case 'ctrl+right':
      case 'alt+right':
      case 'alt+f':
        return this.#move(this.#wordEnd());
      case 'backspace':
        return this.#cut(this.#previous(), cursor);
      case 'delete':
        return this.#cut(cursor, this.#next());
      case 'ctrl+backspace':
      case 'alt+backspace':
        return this.#kill(this.#wordStart(), cursor);
      case 'ctrl+w':
        return this.#kill(this.#spaceStart(), cursor);
      case 'ctrl+delete':
      case 'alt+d':
      case 'alt+delete':
        return this.#kill(cursor, this.#wordEnd());
      case 'ctrl+u':
        return this.#kill(this.#lineStart(), cursor);
      case 'ctrl+k':
        return this.#kill(cursor, this.#lineEnd());
      case 'ctrl+y':
        this.insert(this.#killed);
        return 'changed';
      case 'up':
      case 'ctrl+p':
        return this.#vertical(-1);
      case 'down':
      case 'ctrl+n':
        return this.#vertical(1);
      case 'ctrl+r':
        if (!this.#history) return 'none';
        this.#beforeSearch = text;
        this.search = { query: '', found: true };
        this.#position = null;
        return 'changed';
      default:
        return 'none';
    }
  }

  /* ------------------------------------------------------- Movement ------ */

  #previous(): number {
    return this.cursor - (graphemes(this.text.slice(0, this.cursor)).at(-1)?.length ?? 0);
  }

  #next(): number {
    return this.cursor + (graphemes(this.text.slice(this.cursor, this.cursor + 200))[0]?.length ?? 0);
  }

  #lineStart(): number {
    return this.text.lastIndexOf('\n', this.cursor - 1) + 1;
  }

  #lineEnd(): number {
    const end = this.text.indexOf('\n', this.cursor);
    return end < 0 ? this.text.length : end;
  }

  #wordStart(): number {
    const chars = [...this.text.slice(0, this.cursor)];
    while (chars.length > 0 && !WORD.test(chars.at(-1)!)) chars.pop();
    while (chars.length > 0 && WORD.test(chars.at(-1)!)) chars.pop();
    return chars.join('').length;
  }

  #wordEnd(): number {
    let at = this.cursor;
    const chars = [...this.text.slice(at)];
    while (chars.length > 0 && !WORD.test(chars[0]!)) at += chars.shift()!.length;
    while (chars.length > 0 && WORD.test(chars[0]!)) at += chars.shift()!.length;
    return at;
  }

  /** Back over spaces and then over everything that isn't one: Ctrl+W takes a whole path. */
  #spaceStart(): number {
    return this.text.slice(0, this.cursor).replace(/\S*\s*$/, '').length;
  }

  #move(to: number): EditorAction {
    if (to === this.cursor) return 'none';
    this.cursor = to;
    return 'changed';
  }

  /** Between the lines of the input first, and through the history from its first and last line. */
  #vertical(step: -1 | 1): EditorAction {
    const start = this.#lineStart();
    const column = this.cursor - start;
    if (step < 0 && start > 0) {
      const above = this.text.lastIndexOf('\n', start - 2) + 1;
      return this.#move(Math.min(above + column, start - 1));
    }
    if (step > 0 && this.#lineEnd() < this.text.length) {
      const below = this.#lineEnd() + 1;
      const end = this.text.indexOf('\n', below);
      return this.#move(Math.min(below + column, end < 0 ? this.text.length : end));
    }
    return this.#travel(step);
  }

  #travel(step: -1 | 1): EditorAction {
    const entries = this.#history?.entries ?? [];
    const position = (this.#position ?? entries.length) + step;
    if (position < 0 || position > entries.length) return 'none';
    if (this.#position === null) this.#draft = this.text;
    this.replace(position === entries.length ? this.#draft : entries[position]!);
    this.#position = position === entries.length ? null : position;
    return 'changed';
  }

  /* -------------------------------------------------------- Changes ------ */

  #cut(from: number, to: number): EditorAction {
    if (from === to) return 'none';
    this.replace(this.text.slice(0, from) + this.text.slice(to), from);
    this.#position = null;
    return 'changed';
  }

  #kill(from: number, to: number): EditorAction {
    if (from !== to) this.#killed = this.text.slice(from, to);
    return this.#cut(from, to);
  }

  /* --------------------------------------------------------- Search ------ */

  #searchKey(input: Input): EditorAction {
    const search = this.search!;
    if (input.type !== 'key') {
      search.query += input.text.replace(/\n/g, ' ');
      this.#find(this.#position ?? this.#history!.entries.length - 1);
      return 'changed';
    }
    switch (input.key) {
      case 'ctrl+r':
        this.#find((this.#position ?? this.#history!.entries.length) - 1);
        return 'changed';
      case 'backspace':
        search.query = graphemes(search.query).slice(0, -1).join('');
        this.#find(this.#history!.entries.length - 1);
        return 'changed';
      case 'escape':
      case 'ctrl+g':
      case 'ctrl+c':
        this.search = null;
        this.#position = null;
        this.replace(this.#beforeSearch);
        return 'changed';
      case 'enter':
        this.search = null;
        this.#position = null;
        return 'submit';
      default: {
        // Any other key takes the command that was found and works on it.
        this.search = null;
        const action = this.#key(input.key);
        return action === 'none' ? 'changed' : action;
      }
    }
  }

  /** Looks for the query from `from` back to the oldest command. */
  #find(from: number): void {
    const search = this.search!;
    if (search.query === '') {
      search.found = true;
      this.#position = null;
      return this.replace(this.#beforeSearch);
    }
    const index = this.#history!.entries.slice(0, from + 1).findLastIndex((entry) => entry.includes(search.query));
    search.found = index >= 0;
    if (index < 0) return;
    this.#position = index;
    const entry = this.#history!.entries[index]!;
    this.replace(entry, entry.indexOf(search.query) + search.query.length);
  }
}
