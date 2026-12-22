import type { RuntimeDescriptor, RuntimeId } from '../../../runtime/types';
import { basename, dirname, extname, resolvePath } from '../../../vfs/paths';
import type { ProjectFs } from '../../../vfs/types';
import { relativePath } from '../format';
import { closest } from './advice';
import { isTypeScript } from './files';
import { CommandError, toText, type Command, type CommandIo, type ShellContext } from './types';

/**
 * One command for every language that is there. They come from the list of
 * runtimes, so a new language needs nothing here to show up.
 */

/** How a program is given on the command line itself. */
const INLINE: Partial<Record<RuntimeId, string[]>> = { python: ['-c'], javascript: ['-e', '-c'], php: ['-r'], sql: ['-c'] };
const EXAMPLES: Partial<Record<RuntimeId, string>> = {
  python: 'python main.py\npython -c "print(1 + 1)"\npython -m unittest\npython main.py < input.txt',
  javascript: 'run main.js\nrun main.ts\nrun -e "console.log(1 + 1)"\nrun main.js < input.txt',
  sql: 'sql queries.sql\nsql "select 1 + 1"\nsql .tables',
};
/** Switches of the real programs that make no difference here. */
const IGNORED: Partial<Record<RuntimeId, RegExp>> = { python: /^-(u|B|E|s|S|I|O|OO|q)$/ };
/** What people call these programs elsewhere. */
export const ALIASES: Record<string, string> = { python3: 'python', py: 'python', sqlite3: 'sql', sqlite: 'sql' };

const MAIN_NAMES = ['main', 'index', 'app', 'program'];
const HIDDEN = "name not like 'sqlite\\_%' escape '\\'";
const DOT_COMMANDS: Record<string, string> = {
  '.tables': `select name, type from sqlite_schema where type in ('table', 'view') and ${HIDDEN} order by name`,
  '.schema': `select sql from sqlite_schema where sql is not null and ${HIDDEN} order by rootpage`,
};
/** Python modules that need something a browser tab doesn't have. */
const MODULES: Record<string, string> = {
  pip: 'Type pip on its own to see what it can do here.',
  ensurepip: 'Type pip on its own to see what it can do here.',
  venv: 'Every run of Python starts clean, so there is no need for virtual environments.',
  virtualenv: 'Every run of Python starts clean, so there is no need for virtual environments.',
  'http.server': 'A browser tab can’t be a web server. Type preview to look at the pages of this project.',
  idlelib: 'IDLE opens desktop windows, and a browser tab can’t.',
};

export function runtimeCommands(descriptors: RuntimeDescriptor[]): Command[] {
  // "run" takes any program, also when no language calls its own command that.
  const byName = new Map<string, RuntimeDescriptor[]>([['run', []]]);
  for (const descriptor of descriptors) byName.set(descriptor.command, [...(byName.get(descriptor.command) ?? []), descriptor]);
  return [...byName].map(([name, own]) => define(name, own, descriptors));
}

function define(name: string, own: RuntimeDescriptor[], all: RuntimeDescriptor[]): Command {
  const main = own[0];
  const isSql = main?.id === 'sql';
  const languages = own.map((descriptor) => descriptor.name).join(' and ');
  const extensions = (name === 'run' ? all : own).flatMap((descriptor) => descriptor.extensions);
  const blocks = [
    own.map((descriptor) => `${descriptor.name}: ${descriptor.engine}`).join('\n'),
    (main && EXAMPLES[main.id]) ?? '',
    [...new Set(own.flatMap(({ limitations }) => limitations))].join('\n'),
  ];
  return {
    name,
    group: 'Programs',
    usage: isSql ? 'file or statement' : main?.repl ? '[file] [arguments]' : 'file [arguments]',
    summary: name === 'run' ? 'Runs a file in any language DuckCode knows.' : `Runs ${languages}.`,
    details: blocks.filter(Boolean).join('\n\n'),
    literal: isSql,
    wants: (path) => extensions.includes(extname(path)) || (name === 'run' && isPage(path)),
    run: (args, io, shell) => start(name, own, args, io, shell),
  };
}

const isPage = (path: string): boolean => /\.html?$/i.test(path);

async function start(name: string, own: RuntimeDescriptor[], args: string[], io: CommandIo, shell: ShellContext): Promise<number> {
  const main = own[0];
  if (args[0] === '--version' || (args[0] === '-V' && args.length === 1)) {
    io.out(own.map((descriptor) => `${descriptor.name}: ${descriptor.engine}\n`).join(''));
    return 0;
  }
  if (args[0] === '--help' || args[0] === '-h') {
    return shell.commands().find((command) => command.name === 'help')!.run([name], io, shell);
  }
  if (main?.id === 'sql') return startSql(main, args, io, shell);

  let at = 0;
  while (main && IGNORED[main.id]?.test(args[at] ?? '')) at++;
  const [first, ...rest] = args.slice(at);
  if (main && first && INLINE[main.id]?.includes(first)) {
    if (rest[0] === undefined) throw new CommandError(`${first} needs a program: ${name} ${first} "…"`, 2);
    return launch(main, '', io, shell, { code: rest[0], args: rest.slice(1) });
  }
  if (main?.id === 'python' && first === '-m') return startModule(main, rest, io, shell);
  if (first === undefined || first === '-') return startWithoutFile(name, own, io, shell);
  if (first.startsWith('-')) throw new CommandError(`There is no option ${first} here. Type help ${name} to see what there is.`, 2);

  const path = findFile(name, first, shell);
  if (isPage(path) && name === 'run') {
    shell.host.openPreview(path);
    return 0;
  }
  return launch(pickRuntime(name, own, path, shell), path, io, shell, { args: rest });
}

function findFile(name: string, written: string, { fs, cwd }: ShellContext): string {
  const path = resolvePath(written, cwd);
  const stat = fs.stat(path);
  if (stat?.kind === 'file') return path;
  if (stat) throw new CommandError(`${written} is a folder. Name the file in it that should run.`, 2);
  const folder = dirname(path);
  const names = fs.stat(folder)?.kind === 'dir' ? fs.list(folder).filter((entry) => entry.kind === 'file').map((entry) => entry.name) : [];
  const wanted = basename(path);
  const similar = names.find((entry) => entry.startsWith(`${wanted}.`)) ?? closest(wanted, names);
  const hint = similar ? ` Did you mean ${name} ${relativePath(resolvePath(similar, folder), cwd)}?` : '';
  throw new CommandError(`${written} doesn’t exist.${hint}`, 2);
}

function pickRuntime(name: string, own: RuntimeDescriptor[], path: string, { host, cwd }: ShellContext): RuntimeDescriptor {
  const mine = own.find(({ extensions }) => extensions.includes(extname(path)));
  if (mine) return mine;
  const other = host.runtimes.forPath(path);
  const shown = relativePath(path, cwd);
  if (name === 'run') {
    if (other) return other;
    throw new CommandError(`${shown} can be edited here, but not run.`, 126);
  }
  if (other) throw new CommandError(`${shown} is ${other.name}. Try this: ${other.command} ${shown}`, 2);
  // A script without an extension still means what the command says.
  return own[0]!;
}

function startWithoutFile(name: string, own: RuntimeDescriptor[], io: CommandIo, shell: ShellContext): Promise<number> {
  const main = own[0];
  if (main && io.input !== null) return launch(main, '', { ...io, input: null }, shell, { code: toText(io.input) });
  if (main?.repl && io.onScreen) return launch(main, '', io, shell);
  const { fs, cwd, host } = shell;
  const mine = fs.list(cwd).filter((stat) => {
    const runtime = stat.kind === 'file' && !/\.d\.[mc]?ts$|\.(h|hpp)$/i.test(stat.name) ? host.runtimes.forPath(stat.path) : null;
    return runtime !== null && (name === 'run' || own.includes(runtime));
  });
  const stem = (file: string): string => file.slice(0, file.lastIndexOf('.')).toLowerCase();
  const likely = mine.find((stat) => MAIN_NAMES.includes(stem(stat.name))) ?? (mine.length === 1 ? mine[0] : undefined);
  if (name === 'run' && likely) return launch(host.runtimes.forPath(likely.path)!, likely.path, io, shell);
  const example = `${name} ${(likely ?? mine[0])?.name ?? `main${main?.extensions[0] ?? '.js'}`}`;
  const why = main?.id === 'python' && !main.repl ? ' This browser can’t pause Python, so there is no interactive mode.' : '';
  throw new CommandError(`Which file? For example: ${example}${why && `.${why}`}`, 2);
}

/** `python -m`: Python's own way to run a module, started from a line of Python. */
function startModule(python: RuntimeDescriptor, [module, ...args]: string[], io: CommandIo, shell: ShellContext): Promise<number> {
  if (!module || !/^[A-Za-z_][\w.]*$/.test(module)) throw new CommandError('-m needs the name of a module: python -m unittest', 2);
  if (Object.hasOwn(MODULES, module)) throw new CommandError(MODULES[module]!);
  // The import that never happens tells the runtime which package to fetch.
  const code = `import runpy\nif False: import ${module.split('.')[0]}\nrunpy.run_module("${module}", run_name="__main__", alter_sys=True)`;
  return launch(python, '', io, shell, { code, args });
}

function startSql(sql: RuntimeDescriptor, args: string[], io: CommandIo, shell: ShellContext): Promise<number> {
  const rest = args[0] === '-c' ? args.slice(1) : args;
  const text = rest.join(' ').trim();
  if (text === '') {
    if (io.input !== null) return launch(sql, '', { ...io, input: null }, shell, { code: toText(io.input) });
    if (sql.repl && io.onScreen) return launch(sql, '', io, shell);
    throw new CommandError('Give it a file or a statement. For example: sql queries.sql, or sql "select 1 + 1"', 2);
  }
  const statement = DOT_COMMANDS[text.replace(/;$/, '')];
  if (statement) return launch(sql, '', io, shell, { code: statement });
  if (/^\.\w+$/.test(text)) throw new CommandError(`There is no ${text} here. Try .tables or .schema.`, 2);
  // One word is a file. Statements have more of them.
  const isFile = rest.length === 1 && (!/\s/.test(text) || shell.fs.exists(resolvePath(text, shell.cwd)));
  return isFile ? launch(sql, findFile('sql', text, shell), io, shell) : launch(sql, '', io, shell, { code: text });
}

function launch(
  runtime: RuntimeDescriptor,
  entry: string,
  io: CommandIo,
  shell: ShellContext,
  more: { code?: string; args?: string[] } = {},
): Promise<number> {
  if (!runtime.availability.ok) throw new CommandError(runtime.availability.reason, 126);
  return shell.run({ runtime, entry, ...more }, io);
}

/** The TypeScript files a program consists of, as far as its imports tell. */
export function scriptsOf(fs: ProjectFs, entry: string): string[] {
  const found = new Set<string>();
  const visit = (path: string): void => {
    const stat = fs.stat(path);
    if (found.has(path) || found.size >= 100 || stat?.kind !== 'file' || stat.binary || stat.size > 1_000_000) return;
    found.add(path);
    for (const [, specifier] of fs.readText(path).matchAll(/(?:\bfrom|\bimport)\s*\(?\s*['"](\.{1,2}\/[^'"\n]+)['"]/g)) {
      const target = resolvePath(specifier!, dirname(path));
      const bare = target.replace(/\.[mc]?jsx?$/, '');
      const candidates = [target, ...['.ts', '.tsx', '.mts', '.cts', '/index.ts'].map((ending) => bare + ending)];
      const file = candidates.find((candidate) => isTypeScript(candidate) && fs.stat(candidate)?.kind === 'file');
      if (file) visit(file);
    }
  };
  visit(entry);
  return [...found];
}
