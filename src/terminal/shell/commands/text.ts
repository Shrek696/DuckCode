import type { FileContent } from '../../../shared/types';
import { resolvePath } from '../../../vfs/paths';
import { FsError } from '../../../vfs/types';
import { blue, bold, quiet, red } from '../paint';
import { CommandError, readNumber, readOptions, toText, type Command, type CommandIo, type ShellContext } from './types';

/** Longer lines are data. A pattern could take forever on them. */
const MAX_PATTERN_LINE = 20_000;

interface Source {
  name: string;
  content: FileContent;
}

/** The files a command was given, or what comes through the pipe. */
function read(paths: string[], io: CommandIo, { fs, cwd }: ShellContext, example: string): { sources: Source[]; failed: boolean } {
  if (paths.length === 0) {
    if (io.input === null) throw new CommandError(`Which file? For example: ${example}`);
    return { sources: [{ name: '', content: io.input }], failed: false };
  }
  const sources: Source[] = [];
  let failed = false;
  for (const path of paths) {
    try {
      sources.push({ name: path, content: path === '-' ? (io.input ?? '') : fs.read(resolvePath(path, cwd)) });
    } catch (error) {
      if (!(error instanceof FsError)) throw error;
      io.err(`${error.message}\n`);
      failed = true;
    }
  }
  return { sources, failed };
}

/** Without the empty string behind the last line break. */
function linesOf(content: FileContent): string[] {
  const lines = toText(content).split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines.map((line) => line.replace(/\r$/, ''));
}

const cat: Command = {
  name: 'cat',
  group: 'Text',
  usage: '[-n] file',
  summary: 'Prints files. -n numbers the lines.',
  run(args, io, shell) {
    const options = readOptions(args, 'n');
    const { sources, failed } = read(options.rest, io, shell, 'cat README.md');
    let refused = false;
    for (const { name, content } of sources) {
      if (typeof content !== 'string' && io.onScreen) {
        io.err(name ? `${name} is not text. Type open ${name} to look at it.\n` : 'This is not text.\n');
        refused = true;
      } else if (options.has('n')) {
        io.out(linesOf(content).map((line, index) => `${String(index + 1).padStart(6)}  ${line}\n`).join(''));
      } else {
        io.out(content);
      }
    }
    return failed || refused ? 1 : 0;
  },
};

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', '\\': '\\', e: '\u001b', '033': '\u001b' };

const echo: Command = {
  name: 'echo',
  group: 'Text',
  usage: '[-n] [-e] text',
  summary: 'Prints text. -n leaves out the line break, -e understands \\n and \\t.',
  run(args, io) {
    let options = '';
    let at = 0;
    for (; /^-[neE]+$/.test(args[at] ?? ''); at++) options += args[at]!;
    const text = args.slice(at).join(' ');
    const shown = options.includes('e') ? text.replace(/\\(033|[ntre\\])/g, (_, name: string) => ESCAPES[name]!) : text;
    io.out(options.includes('n') ? shown : `${shown}\n`);
    return 0;
  },
};

function firstOrLast(name: 'head' | 'tail', summary: string): Command {
  return {
    name,
    group: 'Text',
    usage: '[-n lines] file',
    summary,
    run(args, io, shell) {
      // "head -5" is as common as "head -n 5".
      const options = readOptions(args.flatMap((arg) => (/^-\d+$/.test(arg) ? ['-n', arg.slice(1)] : [arg])), 'q', 'n');
      const count = readNumber(options.value('n'), 10);
      const { sources, failed } = read(options.rest, io, shell, `${name} -n 5 data.csv`);
      sources.forEach(({ name: file, content }, index) => {
        const lines = linesOf(content);
        const wanted = name === 'head' ? lines.slice(0, count) : lines.slice(Math.max(0, lines.length - count));
        const title = `==> ${file} <==`;
        if (sources.length > 1) io.out(`${index > 0 ? '\n' : ''}${io.onScreen ? quiet(title) : title}\n`);
        io.out(wanted.map((line) => `${line}\n`).join(''));
      });
      return failed ? 1 : 0;
    },
  };
}

const wc: Command = {
  name: 'wc',
  group: 'Text',
  usage: '[-l] [-w] [-m] [-c] file',
  summary: 'Counts lines, words and bytes. -m counts characters.',
  run(args, io, shell) {
    const options = readOptions(args, 'lwcm');
    const { sources, failed } = read(options.rest, io, shell, 'wc main.py');
    const all = !['l', 'w', 'c', 'm'].some(options.has);
    const rows = sources.map(({ name, content }) => {
      const text = toText(content);
      const counts: number[] = [];
      if (all || options.has('l')) counts.push(text.split('\n').length - 1);
      if (all || options.has('w')) counts.push(text.split(/\s+/).filter(Boolean).length);
      if (options.has('m')) counts.push([...text].length);
      if (all || options.has('c')) counts.push(typeof content === 'string' ? new TextEncoder().encode(content).length : content.length);
      return { name, counts };
    });
    if (rows.length > 1) {
      rows.push({ name: 'total', counts: rows[0]!.counts.map((_, index) => rows.reduce((sum, row) => sum + row.counts[index]!, 0)) });
    }
    const width = Math.max(1, ...rows.flatMap(({ counts }) => counts.map((count) => String(count).length)));
    io.out(rows.map(({ name, counts }) => `${[...counts.map((count) => String(count).padStart(width)), ...(name ? [name] : [])].join('  ')}\n`).join(''));
    return failed ? 1 : 0;
  },
};

const grep: Command = {
  name: 'grep',
  group: 'Text',
  usage: '[-i] [-n] [-r] pattern [file]',
  summary: 'Finds lines that match a pattern.',
  details:
    '-i  capitals don’t matter\n-r  all files in a folder\n-n  with line numbers\n-v  lines that don’t match\n-w  whole words\n-c  only count\n-l  only the names of the files\n-F  the pattern is plain text',
  run(args, io, shell) {
    const options = readOptions(args, 'inrRvwclFEhHs', 'e', { 'ignore-case': 'i', recursive: 'r', 'line-number': 'n', count: 'c' });
    const pattern = options.value('e') ?? options.rest[0];
    if (pattern === undefined) throw new CommandError('What should it look for? For example: grep TODO main.py', 2);
    const roots = options.has('e') ? options.rest : options.rest.slice(1);
    const recursive = options.has('r') || options.has('R');
    if (roots.length === 0 && recursive) roots.push('.');
    if (roots.length === 0 && io.input === null) {
      throw new CommandError('In which file? For example: grep TODO main.py, or grep -r TODO for all files.', 2);
    }
    const expression = compile(pattern, options.has('F'), options.has('i'), options.has('w'));
    const paths = roots.flatMap((root) => filesIn(root, recursive, io, shell));
    if (roots.length > 0 && paths.length === 0) return 1;

    const { sources, failed } = read(paths, io, shell, 'grep TODO main.py');
    const named = (sources.length > 1 || recursive || options.has('H')) && !options.has('h');
    const numbered = options.has('n') || (recursive && io.onScreen);
    let total = 0;
    for (const { name, content } of sources) {
      if (typeof content !== 'string') continue;
      let count = 0;
      let out = '';
      linesOf(content).forEach((line, index) => {
        expression.lastIndex = 0;
        const matches = line.length <= MAX_PATTERN_LINE ? expression.test(line) : line.includes(pattern);
        if (matches === options.has('v')) return;
        count++;
        const place = `${named && name ? `${name}:` : ''}${numbered ? `${index + 1}:` : ''}`;
        const shown = io.onScreen && matches && line.length <= MAX_PATTERN_LINE ? highlight(line, expression) : line;
        out += `${place && io.onScreen ? `${blue(place)} ` : place}${shown}\n`;
      });
      total += count;
      if (options.has('l')) out = count > 0 ? `${name}\n` : '';
      else if (options.has('c')) out = `${named ? `${name}:` : ''}${count}\n`;
      if (out) io.out(out);
    }
    if (failed) return 2;
    return total > 0 ? 0 : 1;
  },
};

function filesIn(root: string, recursive: boolean, io: CommandIo, { fs, cwd }: ShellContext): string[] {
  const path = resolvePath(root, cwd);
  if (fs.stat(path)?.kind !== 'dir') return [root];
  if (!recursive) {
    io.err(`${root} is a folder. Use grep -r to look inside.\n`);
    return [];
  }
  const prefix = root === '.' ? '' : `${root.replace(/\/+$/, '')}/`;
  return fs
    .walk(path)
    .filter((stat) => stat.kind === 'file' && !stat.binary && !/\/(node_modules|\.git)\//.test(stat.path))
    .map((stat) => prefix + stat.path.slice(path === '/' ? 1 : path.length + 1));
}

const highlight = (line: string, expression: RegExp): string => line.replace(expression, (match) => (match ? bold(red(match)) : match));

function compile(pattern: string, plain: boolean, ignoreCase: boolean, wholeWord: boolean): RegExp {
  const source = plain ? pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : pattern;
  try {
    const flags = ignoreCase ? 'gi' : 'g';
    return wholeWord ? new RegExp(`(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`, `${flags}u`) : new RegExp(source, flags);
  } catch (error) {
    const reason = error instanceof Error ? error.message.replace(/^Invalid regular expression:\s*(?:\/.*\/[a-z]*:\s*)?/s, '') : '';
    throw new CommandError(`The pattern is not valid: ${reason}. Use -F to look for it as plain text.`, 2);
  }
}

const sort: Command = {
  name: 'sort',
  group: 'Text',
  usage: '[-n] [-r] [-u] file',
  summary: 'Sorts lines. -n by number, -r backwards, -u without repeats.',
  run(args, io, shell) {
    const options = readOptions(args, 'nruf');
    const { sources, failed } = read(options.rest, io, shell, 'sort names.txt');
    const byText = (a: string, b: string): number => (options.has('f') ? a.localeCompare(b, 'en') : a < b ? -1 : a > b ? 1 : 0);
    const number = (line: string): number => Number.parseFloat(line) || 0;
    const lines = sources.flatMap(({ content }) => linesOf(content));
    lines.sort(options.has('n') ? (a, b) => number(a) - number(b) || byText(a, b) : byText);
    if (options.has('r')) lines.reverse();
    io.out((options.has('u') ? [...new Set(lines)] : lines).map((line) => `${line}\n`).join(''));
    return failed ? 1 : 0;
  },
};

const uniq: Command = {
  name: 'uniq',
  group: 'Text',
  usage: '[-c] [-d] file',
  summary: 'Leaves out lines that repeat the one before. -c counts them, -d shows only those.',
  run(args, io, shell) {
    const options = readOptions(args, 'cd');
    const { sources, failed } = read(options.rest, io, shell, 'sort names.txt | uniq');
    const groups: { line: string; count: number }[] = [];
    for (const line of sources.flatMap(({ content }) => linesOf(content))) {
      const last = groups.at(-1);
      if (last?.line === line) last.count++;
      else groups.push({ line, count: 1 });
    }
    const wanted = options.has('d') ? groups.filter(({ count }) => count > 1) : groups;
    io.out(wanted.map(({ line, count }) => `${options.has('c') ? `${String(count).padStart(5)}  ` : ''}${line}\n`).join(''));
    return failed ? 1 : 0;
  },
};

export const TEXT_COMMANDS: Command[] = [
  cat,
  echo,
  firstOrLast('head', 'Prints the first lines of a file, 10 unless you say how many.'),
  firstOrLast('tail', 'Prints the last lines of a file, 10 unless you say how many.'),
  wc,
  grep,
  sort,
  uniq,
];
