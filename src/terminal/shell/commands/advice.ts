import type { RuntimeDescriptor } from '../../../runtime/types';

/**
 * Commands people try because they exist elsewhere. Each answer says what is
 * possible here instead. Nothing pretends to work.
 */
const JAVASCRIPT_TOOL = 'This needs Node.js, which can’t run in a browser. Plain JavaScript and TypeScript files run without it: run main.js';
const INSTALLER = 'Programs can’t be installed in a browser tab. Type help to see the languages that are here.';
const NETWORK = 'This terminal has no network commands. A program can use the network when that is switched on in the project’s settings.';
const PERMISSIONS = 'Files in a project have no owners, permissions or links.';
const PROCESSES = 'There is one program at a time, and Ctrl+C stops it.';
const VARIABLES = 'This shell has no variables. Give a program its settings as arguments or in a file.';
const EDITOR = 'The editor is right above. Type open and a file name to edit a file.';
const SHELL = 'This is a small shell made for DuckCode, and it can’t run shell scripts.';
const EXIT = 'This terminal belongs to the project and stays open. Ctrl+` hides it.';
const PAGER = 'The terminal scrolls. Use cat to print a file, or open to see it in the editor.';

const ADVICE: Record<string, string> = {
  node: 'Node.js can’t run in a browser. Plain JavaScript runs on the browser’s own engine: run main.js',
  git: 'There is no git here. The side bar has backups under Projects and recovery, and the Project menu exports a ZIP file.',
  sudo: 'There is no administrator here. The terminal sees the files of this project and nothing else.',
  make: 'There is no make here. Run the program itself, for example: run main.js',
  man: 'Type help and the name of a command, for example: help grep',
  date: 'There is no date command here, but a program can tell the time: run -e "console.log(new Date())"',
  unzip: 'ZIP files are opened from the Project menu, with Import a ZIP file.',
  zip: 'The Project menu exports the project as a ZIP file.',
  dir: 'Use ls to list files.',
  del: 'Use rm to delete files.',
  copy: 'Use cp to copy files.',
  move: 'Use mv to move or rename files.',
  ren: 'Use mv to move or rename files.',
  type: 'Use cat to print a file.',
  cls: 'Use clear, or press Ctrl+L.',
  md: 'Use mkdir to make a folder.',
  venv: 'Every run of Python starts clean, so there is no need for virtual environments.',
};
const GROUPS: [string, string][] = [
  ['npm npx yarn pnpm bun deno ts-node tsx nodemon vite webpack jest vitest eslint prettier nvm', JAVASCRIPT_TOOL],
  ['apt apt-get brew winget choco scoop dnf yum pacman snap conda gem cargo composer docker systemctl', INSTALLER],
  ['curl wget ssh scp ftp ping nc telnet nslookup dig', NETWORK],
  ['chmod chown chgrp umask ln', PERMISSIONS],
  ['ps kill killall pkill top htop jobs bg fg nohup', PROCESSES],
  ['export env set unset printenv alias', VARIABLES],
  ['vim vi nano emacs code notepad ed', EDITOR],
  ['bash sh zsh fish powershell pwsh cmd source', SHELL],
  ['exit logout quit', EXIT],
  ['less more', PAGER],
];
for (const [names, text] of GROUPS) for (const name of names.split(' ')) ADVICE[name] = text;

/** Commands of languages as they are called elsewhere. */
const LANGUAGES: Record<string, string> = {
  go: 'Go', java: 'Java', javac: 'Java', rustc: 'Rust', ruby: 'Ruby', irb: 'Ruby', perl: 'Perl', dotnet: 'C#', csc: 'C#',
  kotlinc: 'Kotlin', swift: 'Swift', lua: 'Lua', R: 'R', Rscript: 'R', julia: 'Julia', ghc: 'Haskell', php: 'PHP',
  gcc: 'C', clang: 'C', cc: 'C', 'g++': 'C++', 'clang++': 'C++', 'c++': 'C++',
};

export function adviceFor(name: string, runtimes: RuntimeDescriptor[]): string | null {
  const language = Object.hasOwn(LANGUAGES, name) ? LANGUAGES[name]! : null;
  if (language) {
    const runtime = runtimes.find((candidate) => candidate.name === language);
    return runtime
      ? `${language} programs start like this: ${runtime.command} main${runtime.extensions[0]}`
      : `${language} can’t run in DuckCode. Its files can be edited, but not started.`;
  }
  return Object.hasOwn(ADVICE, name) ? ADVICE[name]! : null;
}

/** The known name that is most like the one that was typed, if one is close. */
export function closest(name: string, names: string[]): string | null {
  let best: string | null = null;
  let distance = name.length <= 3 ? 2 : 3;
  for (const candidate of names) {
    const found = editDistance(name.toLowerCase(), candidate.toLowerCase());
    if (found < distance) {
      best = candidate;
      distance = found;
    }
  }
  return best;
}

/** Characters added, left out, changed, or swapped with their neighbour. */
function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return Infinity;
  const rows: number[][] = [Array.from({ length: b.length + 1 }, (_, index) => index)];
  for (let i = 1; i <= a.length; i++) {
    const above = rows[i - 1]!;
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      let cost = Math.min(above[j]! + 1, row[j - 1]! + 1, above[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cost = Math.min(cost, rows[i - 2]![j - 2]! + 1);
      row.push(cost);
    }
    rows.push(row);
  }
  return rows[a.length]![b.length]!;
}
