import type { RuntimeDescriptor } from '../../../runtime/types';
import type { FileContent } from '../../../shared/types';
import type { ProjectFs } from '../../../vfs/types';
import type { TerminalHost } from '../../types';
import type { History } from '../history';

/** What a command reads from and writes to. A pipe or a file may be at either end. */
export interface CommandIo {
  /** From a pipe or a file. Null when there is neither. */
  input: FileContent | null;
  out(content: FileContent): void;
  err(text: string): void;
  /** Output goes to the screen, so colours and columns are welcome. */
  onScreen: boolean;
  /** The same for errors. */
  errorsOnScreen: boolean;
  columns: number;
  /** Ctrl+C. */
  signal: AbortSignal;
  /** The command as it was typed, for the panels that follow a run. */
  source: string;
}

export interface ShellContext {
  readonly host: TerminalHost;
  readonly fs: ProjectFs;
  readonly cwd: string;
  readonly history: History;
  changeDirectory(path: string): void;
  previousDirectory(): string;
  commands(): Command[];
  /** Empties the screen. */
  clear(): void;
  /** Runs a program and shows what it prints. */
  run(call: ProgramCall, io: CommandIo): Promise<number>;
}

export interface ProgramCall {
  runtime: RuntimeDescriptor;
  /** Empty for inline code and for the interactive mode. */
  entry: string;
  code?: string;
  args?: string[];
}

export type CommandGroup = 'Programs' | 'Files' | 'Text' | 'Other';

export interface Command {
  name: string;
  group: CommandGroup;
  /** Without the name: "[-a] [-l] [folder]". */
  usage: string;
  summary: string;
  details?: string;
  /** Arguments are taken as they are: in "select * from t" the * is no file name pattern. */
  literal?: boolean;
  /** The files this command is for, which completion offers first. */
  wants?: (path: string) => boolean;
  run(args: string[], io: CommandIo, shell: ShellContext): number | Promise<number>;
}

/** Something the user can fix. Shown after the name of the command. */
export class CommandError extends Error {
  readonly exitCode: number;

  constructor(message: string, exitCode = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}

export interface Options {
  has(flag: string): boolean;
  value(flag: string): string | undefined;
  rest: string[];
}

/**
 * Reads "-la", "-n 5" and "-n5". `flags` and `values` list the letters a command
 * knows, `long` gives them longer names.
 */
export function readOptions(args: string[], flags: string, values = '', long: Record<string, string> = {}): Options {
  const found = new Map<string, string>();
  const rest: string[] = [];
  const queue = [...args];
  for (let arg = queue.shift(); arg !== undefined; arg = queue.shift()) {
    if (arg === '--') {
      rest.push(...queue.splice(0));
    } else if (!arg.startsWith('-') || arg === '-') {
      rest.push(arg);
    } else {
      const name = arg.startsWith('--') ? long[arg.slice(2)] : null;
      if (name === undefined) throw new CommandError(`There is no option ${arg} here.`, 2);
      const letters = name ?? arg.slice(1);
      for (let index = 0; index < letters.length; index++) {
        const letter = letters[index]!;
        if (values.includes(letter)) {
          const value = letters.slice(index + 1) || queue.shift();
          if (value === undefined) throw new CommandError(`-${letter} needs a value.`, 2);
          found.set(letter, value);
          break;
        }
        if (!flags.includes(letter)) throw new CommandError(`There is no option -${letter} here.`, 2);
        found.set(letter, '');
      }
    }
  }
  return { has: (flag) => found.has(flag), value: (flag) => found.get(flag), rest };
}

export function readNumber(text: string | undefined, fallback: number): number {
  if (text === undefined) return fallback;
  if (!/^\d+$/.test(text)) throw new CommandError(`“${text}” is not a number.`, 2);
  return Number(text);
}

export function toText(content: FileContent): string {
  return typeof content === 'string' ? content : new TextDecoder().decode(content);
}
