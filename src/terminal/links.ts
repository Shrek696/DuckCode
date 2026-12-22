import type { IBufferCell, ILink, ILinkProvider, Terminal } from '@xterm/xterm';
import type { SourceLocation } from '../shared/types';
import { resolvePath } from '../vfs/paths';
import type { ProjectFs } from '../vfs/types';

/** Places in files that a program mentions: "/src/main.ts:3:5", 'File "/main.py", line 3'. */
export interface Reference {
  start: number;
  end: number;
  name: string;
  line: number;
  column?: number;
}

/** Longer lines are data, and looking at them on every mouse move would be slow. */
const MAX_LENGTH = 4000;
const PATH_CHAR = /[^\s'"`()<>[\]{}|,;*?=]/;

export function findReferences(text: string): Reference[] {
  if (text.length > MAX_LENGTH) return [];
  const found: Reference[] = [];
  const add = (reference: Reference): void => {
    if (!found.some(({ start, end }) => reference.start < end && start < reference.end)) found.push(reference);
  };
  // Python, and PHP: "in /main.php on line 3"
  for (const match of text.matchAll(/File "([^"\n]{1,500})", line (\d{1,7})|\bin (\/[^\s:]{1,500}) on line (\d{1,7})/g)) {
    add({ start: match.index, end: match.index + match[0].length, name: match[1] ?? match[3]!, line: Number(match[2] ?? match[4]) });
  }
  // Everything else: the numbers first, then backwards to where the name starts.
  for (const match of text.matchAll(/[:(](\d{1,7})(?:[:,](\d{1,7}))?/g)) {
    let start = match.index;
    while (start > 0 && match.index - start < 500 && PATH_CHAR.test(text[start - 1]!)) start--;
    const name = text.slice(start, match.index).replace(/^(?:file:\/\/|:+)/, '');
    if (!/\.\w{1,10}$/.test(name) || /^[a-z]+:\/\//i.test(name)) continue;
    const closed = match[0].startsWith('(') && text[match.index + match[0].length] === ')' ? 1 : 0;
    add({
      start: match.index - name.length,
      end: match.index + match[0].length + closed,
      name,
      line: Number(match[1]),
      ...(match[2] !== undefined && { column: Number(match[2]) }),
    });
  }
  return found;
}

/** The file a name stands for, if there is one. Programs may name it from the folder they ran in or from the root. */
export function locate(fs: ProjectFs, cwd: string, { name, line, column }: Reference): SourceLocation | null {
  for (const candidate of [name, name.replace(/^\/project(?=\/)/, '')]) {
    for (const folder of [cwd, '/']) {
      try {
        const path = resolvePath(candidate, folder);
        if (fs.stat(path)?.kind === 'file') return { path, line, ...(column !== undefined && { column }) };
      } catch {
        // Not a name a file could have.
      }
    }
  }
  return null;
}

export class FileLinks implements ILinkProvider {
  readonly #terminal: Terminal;
  readonly #find: (reference: Reference) => SourceLocation | null;
  readonly #open: (location: SourceLocation) => void;

  constructor(terminal: Terminal, find: (reference: Reference) => SourceLocation | null, open: (location: SourceLocation) => void) {
    this.#terminal = terminal;
    this.#find = find;
    this.#open = open;
  }

  provideLinks(row: number, callback: (links: ILink[] | undefined) => void): void {
    const { text, cells } = this.#readLine(row - 1);
    const links = findReferences(text).flatMap((reference): ILink[] => {
      const location = this.#find(reference);
      const start = cells[reference.start];
      const end = cells[reference.end - 1];
      if (!location || !start || !end) return [];
      return [{ range: { start, end }, text: text.slice(reference.start, reference.end), activate: () => this.#open(location) }];
    });
    callback(links.length > 0 ? links : undefined);
  }

  /** The whole line a row belongs to, and the cell of each UTF-16 unit in it. */
  #readLine(row: number): { text: string; cells: { x: number; y: number }[] } {
    const buffer = this.#terminal.buffer.active;
    let first = row;
    while (first > 0 && row - first < 50 && buffer.getLine(first)?.isWrapped) first--;
    let text = '';
    const cells: { x: number; y: number }[] = [];
    let cell: IBufferCell | undefined;
    for (let y = first; y === first || (y - first < 50 && buffer.getLine(y)?.isWrapped); y++) {
      const line = buffer.getLine(y);
      if (!line) break;
      for (let x = 0; x < this.#terminal.cols; x++) {
        cell = line.getCell(x, cell);
        if (!cell || cell.getWidth() === 0) continue;
        const chars = cell.getChars() || ' ';
        for (let unit = 0; unit < chars.length; unit++) cells.push({ x: x + 1, y: y + 1 });
        text += chars;
      }
    }
    return { text, cells };
  }
}
