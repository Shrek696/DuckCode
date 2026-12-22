import { basename, dirname, extname, isWithin, joinPath, resolvePath } from '../../../vfs/paths';
import { FsError, type FileStat, type ProjectFs } from '../../../vfs/types';
import { formatSize, inColumns, plural, relativePath } from '../format';
import { blue, bold, green, quiet } from '../paint';
import { matchName } from '../wildcard';
import { CommandError, readNumber, readOptions, type Command, type CommandIo, type ShellContext } from './types';

const ORIGIN = { origin: 'terminal' } as const;
const MAX_TREE = 2000;

function need(fs: ProjectFs, path: string): FileStat {
  const stat = fs.stat(path);
  if (!stat) throw new FsError('ENOENT', path, `${path} doesn’t exist.`);
  return stat;
}

/** Works through a list, reports each problem and goes on. Fails if there was one. */
function forEach<Item>(items: Item[], io: CommandIo, work: (item: Item) => void): number {
  let exitCode = 0;
  for (const item of items) {
    try {
      work(item);
    } catch (error) {
      if (!(error instanceof FsError) && !(error instanceof CommandError)) throw error;
      io.err(`${error.message}\n`);
      exitCode = 1;
    }
  }
  return exitCode;
}

const ls: Command = {
  name: 'ls',
  group: 'Files',
  usage: '[-a] [-l] [-1] [-R] [folder or file]',
  summary: 'Lists files and folders.',
  details: '-a  also names that start with a dot\n-l  one per line, with size and date\n-1  one per line\n-R  everything inside folders too',
  run(args, io, { fs, cwd, host }) {
    const options = readOptions(args, 'aA1lhRF', '', { all: 'a' });
    const hidden = options.has('a') || options.has('A');
    const colour = (stat: FileStat, text: string): string => {
      if (!io.onScreen) return text;
      if (stat.kind === 'dir') return bold(blue(text));
      return host.runtimes.forPath(stat.path) ? green(text) : text;
    };
    const show = (entries: { stat: FileStat; name: string }[]): string => {
      const names = entries.map(({ stat, name }) => {
        const text = stat.kind === 'dir' && io.onScreen ? `${name}/` : name;
        return { text, shown: colour(stat, text) };
      });
      if (options.has('l')) {
        const sizes = entries.map(({ stat }) => (stat.kind === 'dir' ? '' : formatSize(stat.size)));
        const width = Math.max(0, ...sizes.map((size) => size.length));
        return entries
          .map(({ stat }, index) => {
            const date = formatDate(stat.mtime);
            return `${sizes[index]!.padStart(width)}  ${io.onScreen ? quiet(date) : date}  ${names[index]!.shown}\n`;
          })
          .join('');
      }
      return options.has('1') || !io.onScreen ? names.map(({ shown }) => `${shown}\n`).join('') : inColumns(names, io.columns);
    };

    const files: { stat: FileStat; name: string }[] = [];
    const folders: { path: string; name: string }[] = [];
    const exitCode = forEach(options.rest.length > 0 ? options.rest : ['.'], io, (name) => {
      const stat = need(fs, resolvePath(name, cwd));
      if (stat.kind === 'file') files.push({ stat, name });
      else folders.push({ path: stat.path, name });
    });
    if (options.has('R')) {
      for (const { path } of [...folders]) {
        const below = fs.walk(path).filter((stat) => stat.kind === 'dir' && (hidden || !stat.path.slice(path.length).includes('/.')));
        folders.push(...below.map((stat) => ({ path: stat.path, name: relativePath(stat.path, cwd) })));
      }
    }
    const blocks = files.length > 0 ? [show(files)] : [];
    for (const { path, name } of folders) {
      const entries = fs.list(path).filter((stat) => hidden || !stat.name.startsWith('.'));
      const title = folders.length + files.length > 1 ? `${name}:\n` : '';
      blocks.push(title + show(entries.map((stat) => ({ stat, name: stat.name }))));
    }
    io.out(blocks.join('\n'));
    return exitCode;
  },
};

function formatDate(time: number): string {
  const date = new Date(time);
  const two = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

const cd: Command = {
  name: 'cd',
  group: 'Files',
  usage: '[folder]',
  summary: 'Goes to another folder. Without a name it goes to the root of the project, with - to the folder before.',
  run([target = '/', ...more], io, shell) {
    if (more.length > 0) throw new CommandError('Too many names. Put a name with spaces in quotes.');
    const path = target === '-' ? shell.previousDirectory() : resolvePath(target, shell.cwd);
    if (need(shell.fs, path).kind === 'file') throw new CommandError(`${target} is a file, not a folder.`);
    shell.changeDirectory(path);
    if (target === '-') io.out(`${path}\n`);
    return 0;
  },
};

const pwd: Command = {
  name: 'pwd',
  group: 'Files',
  usage: '',
  summary: 'Prints the folder you are in. / is the root of the project.',
  run(_, io, { cwd }) {
    io.out(`${cwd}\n`);
    return 0;
  },
};

const mkdir: Command = {
  name: 'mkdir',
  group: 'Files',
  usage: '[-p] folder',
  summary: 'Makes folders. -p also makes the folders in between and doesn’t mind existing ones.',
  run(args, io, { fs, cwd }) {
    const options = readOptions(args, 'pv', '', { parents: 'p' });
    if (options.rest.length === 0) throw new CommandError('Which folder? For example: mkdir data');
    return forEach(options.rest, io, (path) => fs.mkdir(resolvePath(path, cwd), { ...ORIGIN, recursive: options.has('p') }));
  },
};

const touch: Command = {
  name: 'touch',
  group: 'Files',
  usage: 'file',
  summary: 'Makes empty files. Existing files stay as they are.',
  run(args, io, { fs, cwd }) {
    const { rest } = readOptions(args, 'c');
    if (rest.length === 0) throw new CommandError('Which file? For example: touch notes.md');
    return forEach(rest, io, (path) => {
      const target = resolvePath(path, cwd);
      if (fs.exists(target)) return;
      if (path.endsWith('/')) throw new CommandError(`${path} is the name of a folder. Use mkdir to make one.`);
      fs.writeFile(target, '', { ...ORIGIN, createParents: false });
    });
  },
};

interface Move {
  from: string;
  to: string;
}

/** `cp a b` and `cp a b folder`: where each source goes. */
function destinations(paths: string[], { fs, cwd }: ShellContext): Move[] {
  if (paths.length < 2) throw new CommandError('Needs a source and a destination.');
  const written = paths.at(-1)!;
  const target = resolvePath(written, cwd);
  const intoFolder = fs.stat(target)?.kind === 'dir';
  if (!intoFolder) {
    const isFolder = fs.stat(resolvePath(paths[0]!, cwd))?.kind === 'dir';
    if (paths.length > 2 || (written.endsWith('/') && !isFolder)) throw new CommandError(`There is no folder ${written}`);
    need(fs, dirname(target));
  }
  return paths.slice(0, -1).map((path) => {
    const from = resolvePath(path, cwd);
    return { from, to: intoFolder ? joinPath(target, basename(from)) : target };
  });
}

function replaceFile(fs: ProjectFs, { from, to }: Move, how: 'copy' | 'move'): void {
  if (from === to) throw new CommandError(`${from} and ${to} are the same file.`);
  if (fs.stat(to)?.kind === 'dir') throw new CommandError(`${to} is a folder.`);
  fs[how](from, to, { ...ORIGIN, overwrite: true });
}

const cp: Command = {
  name: 'cp',
  group: 'Files',
  usage: '[-r] source destination',
  summary: 'Copies files, and folders with -r. Replaced files go to the bin.',
  async run(args, io, shell) {
    const { fs, host } = shell;
    const options = readOptions(args, 'rRafv', '', { recursive: 'r' });
    const recursive = ['r', 'R', 'a'].some(options.has);
    await host.saveAll();
    return forEach(destinations(options.rest, shell), io, ({ from, to }) => {
      if (need(fs, from).kind === 'file') return replaceFile(fs, { from, to }, 'copy');
      if (!recursive) throw new CommandError(`${from} is a folder. Use cp -r to copy it with everything in it.`);
      if (isWithin(to, from)) throw new CommandError('A folder can’t be copied into itself.');
      if (!fs.exists(to)) return fs.copy(from, to, ORIGIN);
      // The folder is there already, so its files are put in one by one.
      for (const stat of fs.walk(from)) {
        const place = to + stat.path.slice(from.length);
        if (stat.kind === 'dir') fs.mkdir(place, { ...ORIGIN, recursive: true });
        else replaceFile(fs, { from: stat.path, to: place }, 'copy');
      }
    });
  },
};

const mv: Command = {
  name: 'mv',
  group: 'Files',
  usage: 'source destination',
  summary: 'Moves or renames files and folders. Replaced files go to the bin.',
  async run(args, io, shell) {
    const { fs, host } = shell;
    const { rest } = readOptions(args, 'fv');
    await host.saveAll();
    return forEach(destinations(rest, shell), io, ({ from, to }) => {
      if (need(fs, from).kind === 'file') replaceFile(fs, { from, to }, 'move');
      else fs.move(from, to, ORIGIN);
    });
  },
};

const rm: Command = {
  name: 'rm',
  group: 'Files',
  usage: '[-r] [-f] file',
  summary: 'Deletes files, and folders with -r. You can bring them back from the bin for 30 days.',
  details: '-r  folders with everything in them\n-f  no complaint about names that don’t exist',
  async run(args, io, { fs, cwd, host }) {
    const options = readOptions(args, 'rRfvd', '', { recursive: 'r', force: 'f' });
    if (options.rest.length === 0 && !options.has('f')) throw new CommandError('Which file? For example: rm old.txt');
    await host.saveAll();
    return forEach(options.rest, io, (path) => {
      const target = resolvePath(path, cwd);
      if (target === '/') throw new CommandError('The root of the project can’t be deleted. To empty it, use rm -r *');
      if (!fs.exists(target) && options.has('f')) return;
      if (need(fs, target).kind === 'dir' && !options.has('r') && !options.has('R')) {
        throw new CommandError(`${path} is a folder. Use rm -r to delete it with everything in it.`);
      }
      fs.remove(target, { ...ORIGIN, recursive: true });
    });
  },
};

const tree: Command = {
  name: 'tree',
  group: 'Files',
  usage: '[-a] [-d] [-L depth] [folder]',
  summary: 'Draws folders and what is in them.',
  details: '-a  also names that start with a dot\n-d  folders only\n-L  how many levels',
  run(args, io, { fs, cwd }) {
    const options = readOptions(args, 'ad', 'L');
    const depth = readNumber(options.value('L'), Infinity);
    const root = options.rest[0] ?? '.';
    const start = resolvePath(root, cwd);
    if (need(fs, start).kind === 'file') throw new CommandError(`${root} is a file.`);
    const folder = (name: string): string => (io.onScreen ? bold(blue(name)) : name);
    const lines = [folder(root)];
    const counts = { dir: 0, file: 0 };
    const visit = (path: string, indent: string, level: number): void => {
      if (level > depth) return;
      const entries = fs
        .list(path)
        .filter((stat) => (options.has('a') || !stat.name.startsWith('.')) && (!options.has('d') || stat.kind === 'dir'));
      entries.forEach((stat, index) => {
        const last = index === entries.length - 1;
        counts[stat.kind]++;
        if (lines.length <= MAX_TREE) lines.push(`${indent}${last ? '└── ' : '├── '}${stat.kind === 'dir' ? folder(stat.name) : stat.name}`);
        if (stat.kind === 'dir') visit(stat.path, `${indent}${last ? '    ' : '│   '}`, level + 1);
      });
    };
    visit(start, '', 1);
    const left = counts.dir + counts.file + 1 - lines.length;
    if (left > 0) lines.push(`… and ${left.toLocaleString('en')} more`);
    const summary = `${plural(counts.dir, 'folder')}, ${plural(counts.file, 'file')}`;
    io.out(`${lines.join('\n')}\n\n${io.onScreen ? quiet(summary) : summary}\n`);
    return 0;
  },
};

const find: Command = {
  name: 'find',
  group: 'Files',
  usage: '[folder] [-name "*.py"] [-type f]',
  summary: 'Finds files by name.',
  details: '-name      a name with * and ?, in quotes. -iname ignores capitals\n-path      the same for the whole path\n-type      f for files, d for folders\n-maxdepth  how many levels',
  run(args, io, { fs, cwd }) {
    const roots: string[] = [];
    const tests: ((stat: FileStat, shown: string) => boolean)[] = [];
    let depth = Infinity;
    const queue = [...args];
    for (let arg = queue.shift(); arg !== undefined; arg = queue.shift()) {
      if (!arg.startsWith('-')) {
        roots.push(arg);
        continue;
      }
      const value = queue.shift();
      if (value === undefined) throw new CommandError(`${arg} needs a value.`, 2);
      if (arg === '-name') tests.push((stat) => matchName(value, stat.name));
      else if (arg === '-iname') tests.push((stat) => matchName(value.toLowerCase(), stat.name.toLowerCase()));
      else if (arg === '-path') tests.push((_, shown) => matchName(value, shown));
      else if (arg === '-type' && (value === 'f' || value === 'd')) tests.push((stat) => (stat.kind === 'dir') === (value === 'd'));
      else if (arg === '-maxdepth') depth = readNumber(value, 0);
      else throw new CommandError(`${arg} ${value} is not possible here. Try -name, -iname, -path, -type or -maxdepth.`, 2);
    }
    return forEach(roots.length > 0 ? roots : ['.'], io, (root) => {
      const start = need(fs, resolvePath(root, cwd));
      const prefix = root.replace(/\/+$/, '');
      const base = start.path === '/' ? 1 : start.path.length + 1;
      const found: string[] = [];
      for (const stat of [start, ...(start.kind === 'dir' ? fs.walk(start.path) : [])]) {
        const below = stat === start ? '' : stat.path.slice(base);
        const shown = below ? `${prefix}/${below}` : root;
        const level = below ? below.split('/').length : 0;
        if (level <= depth && tests.every((test) => test(stat, shown))) found.push(`${shown}\n`);
      }
      io.out(found.join(''));
    });
  },
};

export const FILE_COMMANDS: Command[] = [ls, cd, pwd, mkdir, touch, cp, mv, rm, tree, find];
export const isTypeScript = (path: string): boolean => /^\.[mc]?tsx?$/.test(extname(path));
