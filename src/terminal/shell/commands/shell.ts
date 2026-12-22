import { resolvePath } from '../../../vfs/paths';
import { formatDiagnostics, formatSize, inColumns, plural } from '../format';
import { bold, cyan, green, quiet } from '../paint';
import { matchName } from '../wildcard';
import { isTypeScript } from './files';
import { ALIASES } from './runtimes';
import { CommandError, readNumber, readOptions, type Command, type CommandGroup, type CommandIo, type ShellContext } from './types';

const help: Command = {
  name: 'help',
  group: 'Other',
  usage: '[command]',
  summary: 'Shows what this terminal can do.',
  run([name], io, shell) {
    const paint = (colour: (text: string) => string, text: string): string => (io.onScreen ? colour(text) : text);
    if (name !== undefined) {
      const command = shell.commands().find((candidate) => candidate.name === (ALIASES[name] ?? name));
      if (!command) throw new CommandError(`There is no command called ${name}. Type help to see all of them.`);
      io.out(`${paint(bold, command.name)} ${command.usage}\n${command.summary}\n${command.details ? `\n${command.details}\n` : ''}`);
      return 0;
    }
    const { runtimes, projectName } = shell.host;
    const programs = runtimes
      .descriptors()
      .filter(({ availability }) => availability.ok)
      .map((runtime) => {
        const ready = runtime.downloadBytes === 0 || runtimes.status(runtime.id).cached;
        return {
          call: `${runtime.command} ${runtime.id === 'sql' ? 'queries' : 'main'}${runtime.extensions[0]}`,
          about: runtime.name + (ready ? '' : `, ${formatSize(runtime.downloadBytes)} to download the first time`),
        };
      });
    const width = Math.max(0, ...programs.map(({ call }) => call.length)) + 3;
    const group = (title: CommandGroup): string => {
      const names = shell.commands().filter((command) => command.group === title).map((command) => command.name);
      return `  ${paint(quiet, title.padEnd(10))}${names.join('  ')}`;
    };
    io.out(
      `${[
        `This is a small shell for the files of ${paint(bold, projectName)}. It is not the terminal of your computer.`,
        '',
        ...programs.map(({ call, about }) => `  ${paint(cyan, call.padEnd(width))}${about}`),
        '',
        ...(['Programs', 'Files', 'Text', 'Other'] as const).map(group),
        '',
        `${paint(cyan, 'help ls')} explains one command. Combine commands with ${paint(cyan, '| > >> < && || ;')}`,
        'Tab completes names, Up brings back earlier commands, Ctrl+R searches them, Ctrl+C stops a program.',
      ].join('\n')}\n`,
    );
    return 0;
  },
};

const clear: Command = {
  name: 'clear',
  group: 'Other',
  usage: '',
  summary: 'Empties the terminal. Ctrl+L does the same.',
  run(_, __, shell) {
    shell.clear();
    return 0;
  },
};

const history: Command = {
  name: 'history',
  group: 'Other',
  usage: '[-c] [count]',
  summary: 'Lists earlier commands of this project. -c forgets them.',
  run(args, io, shell) {
    const options = readOptions(args, 'c');
    if (options.has('c')) {
      shell.history.clear();
      return 0;
    }
    const { entries } = shell.history;
    const width = String(entries.length).length + 1;
    const lines = entries.map((entry, index) => `${String(index + 1).padStart(width)}  ${entry.replaceAll('\n', `\n${' '.repeat(width + 2)}`)}\n`);
    io.out(lines.slice(Math.max(0, lines.length - readNumber(options.rest[0], lines.length))).join(''));
    return 0;
  },
};

const which: Command = {
  name: 'which',
  group: 'Other',
  usage: 'command',
  summary: 'Says what stands behind a command.',
  run(names, io, shell) {
    if (names.length === 0) throw new CommandError('Which command? For example: which python');
    let exitCode = 0;
    for (const written of names) {
      const name = ALIASES[written] ?? written;
      const engines = shell.host.runtimes.descriptors().filter((runtime) => runtime.command === name);
      if (engines.length > 0) {
        io.out(engines.map((runtime) => `${written}: ${runtime.name}, ${runtime.engine}\n`).join(''));
      } else if (shell.commands().some((command) => command.name === name)) {
        io.out(`${written}: built into this terminal\n`);
      } else {
        io.err(`There is no command called ${written}.\n`);
        exitCode = 1;
      }
    }
    return exitCode;
  },
};

const open: Command = {
  name: 'open',
  group: 'Files',
  usage: 'file',
  summary: 'Opens files in the editor. A line can follow the name: open main.py:12',
  run(args, io, { host, fs, cwd }) {
    if (args.length === 0) throw new CommandError('Which file? For example: open main.py');
    let exitCode = 0;
    for (const written of args) {
      const place = /^(.+?):(\d+)(?::(\d+))?$/.exec(written);
      const exact = resolvePath(written, cwd);
      const path = place && !fs.exists(exact) ? resolvePath(place[1]!, cwd) : exact;
      const stat = fs.stat(path);
      if (stat?.kind === 'file') {
        host.openFile(path, path === exact ? undefined : { path, line: Number(place![2]), ...(place![3] && { column: Number(place![3]) }) });
      } else {
        io.err(stat ? `${written} is a folder.\n` : `${written} doesn’t exist. To make it, type touch ${written}\n`);
        exitCode = 1;
      }
    }
    return exitCode;
  },
};

const isPage = (path: string): boolean => /\.html?$/i.test(path);

const preview: Command = {
  name: 'preview',
  group: 'Programs',
  usage: '[page]',
  summary: 'Shows a web page of the project next to the editor.',
  wants: isPage,
  run([page], _, { host, fs, cwd }) {
    if (page === undefined) {
      if (!fs.walk().some(({ path }) => isPage(path))) throw new CommandError('This project has no web page. Make one first, for example index.html.');
      host.openPreview();
      return 0;
    }
    const path = resolvePath(page, cwd);
    if (fs.stat(path)?.kind !== 'file') throw new CommandError(`${page} doesn’t exist.`);
    if (!isPage(path)) throw new CommandError(`${page} is not a web page. The preview shows HTML files.`);
    host.openPreview(path);
    return 0;
  },
};

const tsc: Command = {
  name: 'tsc',
  group: 'Programs',
  usage: '[file]',
  summary: 'Checks the types of TypeScript files. Without a name it checks all of them.',
  wants: isTypeScript,
  async run(args, io, { host, fs, cwd }) {
    const names = args.filter((arg) => arg !== '--noEmit' && arg !== '--pretty');
    const unknown = names.find((name) => name.startsWith('-'));
    if (unknown) throw new CommandError(`There is no option ${unknown} here. This only checks types, with the options in tsconfig.json.`, 2);
    const paths = names.map((name) => {
      const path = resolvePath(name, cwd);
      if (fs.stat(path)?.kind !== 'file') throw new CommandError(`${name} doesn’t exist.`, 2);
      return path;
    });
    if (names.length === 0) {
      const all = fs.walk().filter((stat) => stat.kind === 'file' && isTypeScript(stat.path) && !stat.path.includes('/node_modules/'));
      paths.push(...all.map((stat) => stat.path));
    }
    if (paths.length === 0) throw new CommandError('This project has no TypeScript files.', 2);
    await host.saveAll();
    const errors = (await host.typeCheck(paths)).filter(({ severity }) => severity === 'error');
    if (errors.length === 0) {
      if (io.onScreen) io.out(`${green('No errors')} in ${plural(paths.length, 'file')}\n`);
      return 0;
    }
    const files = new Set(errors.map(({ path }) => path)).size;
    io.out(`${formatDiagnostics(errors, cwd)}\n${plural(errors.length, 'error')} in ${plural(files, 'file')}\n`);
    return 2;
  },
};

const PIP_HELP = `Packages need no pip here: import one, and DuckCode fetches it when the program starts.
They come from the Pyodide collection, about 300 of them. Others can’t be installed.

  pip install numpy   fetches a package in advance, for working offline
  pip list            packages that are already in this browser
  pip search num      finds packages in the collection`;

const pip: Command = {
  name: 'pip',
  group: 'Programs',
  usage: 'install package | list | search name',
  summary: 'Looks after Python packages.',
  details: PIP_HELP,
  async run([action = 'help', ...names], io, shell) {
    if (!shell.host.runtimes.descriptors().some(({ id, packages }) => id === 'python' && packages)) {
      throw new CommandError('Python packages can’t be installed here.');
    }
    const wanted = names.filter((name) => !name.startsWith('-'));
    const { installPackages, listPackages } = await import('../../../runtime/pip');
    switch (action) {
      case 'list':
      case 'freeze': {
        const installed = (await listPackages()).filter((entry) => entry.installed);
        if (installed.length === 0) io.out('There are no packages in this browser yet. They arrive when a program imports them.\n');
        else io.out(installed.map(({ name, version }) => `${name}==${version}\n`).join(''));
        return 0;
      }
      case 'search': {
        const pattern = `*${(wanted[0] ?? '').toLowerCase()}*`;
        const found = (await listPackages()).filter(({ name }) => matchName(pattern, name.toLowerCase()));
        if (found.length === 0) throw new CommandError(`The collection has no package called ${wanted[0]}.`);
        const texts = found.map(({ name, installed }) => ({ text: name, shown: installed ? green(name) : name }));
        io.out(io.onScreen ? inColumns(texts, io.columns) : texts.map(({ text }) => `${text}\n`).join(''));
        return 0;
      }
      case 'install':
      case 'download':
        if (names.includes('-r')) throw new CommandError('A list of requirements isn’t needed. Packages arrive when a program imports them.');
        if (wanted.length === 0) throw new CommandError('Which package? For example: pip install numpy');
        return install(wanted, io, installPackages);
      case 'uninstall':
        throw new CommandError('Packages are removed together with Python, in the list of languages.');
      default:
        io.out(`${PIP_HELP}\n`);
        return action === 'help' || action === '--help' ? 0 : 2;
    }
  },
};

type Install = (names: string[], options: { signal: AbortSignal }) => Promise<{ name: string; version: string }[]>;

async function install(names: string[], io: CommandIo, installPackages: Install): Promise<number> {
  // "numpy>=2" and "numpy[extra]" name the same package. The collection has one version of it.
  const plain = names.map((name) => name.replace(/[\s[<>=!~;].*$/s, ''));
  if (io.onScreen) io.out(quiet(`Fetching ${plain.join(', ')} from cdn.jsdelivr.net\n`));
  const installed = await installPackages(plain, { signal: io.signal }).catch((error: unknown) => {
    throw new CommandError(error instanceof Error ? error.message : String(error));
  });
  io.out(`Ready to import: ${installed.map(({ name, version }) => `${name} ${version}`).join(', ')}\n`);
  return 0;
}

const constant = (name: string, exitCode: number, summary: string): Command => ({ name, group: 'Other', usage: '', summary, run: () => exitCode });

export const SHELL_COMMANDS: Command[] = [
  preview,
  tsc,
  pip,
  open,
  history,
  which,
  clear,
  help,
  constant('true', 0, 'Does nothing and succeeds.'),
  constant('false', 1, 'Does nothing and fails.'),
];

/** The command for a file whose name was typed as if it were one. */
export function commandForFile(path: string, { host }: ShellContext): string {
  return isPage(path) ? 'preview' : (host.runtimes.forPath(path)?.command ?? 'open');
}
