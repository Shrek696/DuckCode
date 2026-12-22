import { resolvePath } from '../../vfs/paths';
import type { ProjectFs } from '../../vfs/types';
import type { Command } from './commands/types';

/** Finds out what the word at the cursor could become when Tab is pressed. */

export interface Candidate {
  /** What the whole word turns into, without quotes and escapes. */
  word: string;
  /** What a list shows. */
  name: string;
  isFolder: boolean;
}

export interface Completion {
  /** The part of the line that is replaced, as it was typed. */
  start: number;
  end: number;
  /** The word without quotes and escapes. */
  word: string;
  quote: '"' | "'" | '';
  candidates: Candidate[];
}

const FOLDER_COMMANDS = new Set(['cd', 'mkdir', 'tree']);
const COMMAND_COMMANDS = new Set(['help', 'which']);

export function complete(line: string, cursor: number, fs: ProjectFs, cwd: string, commands: Command[]): Completion {
  const { start, word, quote, words, isTarget } = readWords(line.slice(0, cursor));
  const [name] = words;
  const found = { start, end: cursor, word, quote };
  if (!isTarget && (words.length === 0 || (words.length === 1 && COMMAND_COMMANDS.has(name!))) && !word.includes('/')) {
    return { ...found, candidates: startingWith(commands.map((command) => command.name).sort(), word).map((name) => ({ word: name, name, isFolder: false })) };
  }
  const command = isTarget ? undefined : commands.find((candidate) => candidate.name === name);
  return { ...found, candidates: completePath(word, fs, cwd, command) };
}

function completePath(word: string, fs: ProjectFs, cwd: string, command: Command | undefined): Candidate[] {
  const slash = word.lastIndexOf('/') + 1;
  const [folder, start] = [word.slice(0, slash), word.slice(slash)];
  let entries;
  try {
    entries = fs.list(resolvePath(folder === '' ? '.' : folder.replace(/^~\//, '/'), cwd));
  } catch {
    return [];
  }
  const visible = entries.filter((entry) => start.startsWith('.') || !entry.name.startsWith('.'));
  const names = new Set(startingWith(visible.map((entry) => entry.name), start));
  let matches = visible.filter((entry) => names.has(entry.name));
  if (command && FOLDER_COMMANDS.has(command.name)) matches = matches.filter((entry) => entry.kind === 'dir');
  // "python " offers Python files, unless there is nothing but others.
  const wanted = command?.wants ? matches.filter((entry) => entry.kind === 'dir' || command.wants!(entry.path)) : [];
  if (wanted.some((entry) => entry.kind === 'file') || (wanted.length > 0 && start !== '')) matches = wanted;
  return matches.map((entry) => ({ word: folder + entry.name, name: entry.name, isFolder: entry.kind === 'dir' }));
}

/** Capitals only matter when they make a difference. */
function startingWith(names: string[], start: string): string[] {
  const exact = names.filter((name) => name.startsWith(start));
  return exact.length > 0 ? exact : names.filter((name) => name.toLowerCase().startsWith(start.toLowerCase()));
}

/** What all candidates have in common, at least the word itself. */
export function commonStart({ candidates, word }: Completion): string {
  const [first, ...others] = candidates.map((candidate) => [...candidate.word]);
  if (!first) return word;
  let length = first.length;
  for (const other of others) {
    let same = 0;
    while (same < length && first[same] === other[same]) same++;
    length = same;
  }
  const common = first.slice(0, length).join('');
  return common.length >= word.length ? common : word;
}

/** Writes a word so that the shell reads it back the same. */
export function quoteWord(word: string, quote: Completion['quote'], closed: boolean): string {
  if (quote === "'") return `'${word}${closed ? "'" : ''}`;
  if (quote === '"') return `"${word.replace(/["\\$`]/g, '\\$&')}${closed ? '"' : ''}`;
  return word.replace(/[\s'"\\$`|&;<>()*?[\]#{}]/g, '\\$&');
}

interface Words {
  start: number;
  word: string;
  quote: Completion['quote'];
  /** Complete words of the same command before it. */
  words: string[];
  /** The word follows > or <. */
  isTarget: boolean;
}

/** Reads a line up to the cursor. Unlike the parser it takes whatever is unfinished. */
function readWords(line: string): Words {
  let words: string[] = [];
  let word = '';
  let start = 0;
  let quote: Completion['quote'] = '';
  let opened: Completion['quote'] = '';
  let isTarget = false;
  let inWord = false;
  const finish = (): void => {
    if (inWord && !isTarget) words.push(word);
    if (inWord) isTarget = false;
    word = '';
    opened = '';
    inWord = false;
  };
  for (let at = 0; at < line.length; at++) {
    const char = line[at]!;
    if (!quote && /[\s|&;<>]/.test(char)) {
      finish();
      if (/[|&;\n]/.test(char)) words = [];
      if (/[|&;<>\n]/.test(char)) isTarget = char === '<' || char === '>';
      start = at + 1;
      continue;
    }
    inWord = true;
    if (char === quote) quote = '';
    else if (!quote && (char === '"' || char === "'")) opened = quote = char;
    else if (char === '\\' && quote !== "'" && at + 1 < line.length) word += line[++at]!;
    else word += char;
  }
  return { start, word, quote: quote || (word === '' ? opened : ''), words, isTarget };
}
