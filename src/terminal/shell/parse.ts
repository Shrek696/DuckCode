/**
 * Turns a command line into pipelines. The grammar is the part of a Unix shell
 * people use when they type: quotes, escapes, redirects, pipes, ; && and ||.
 * What isn't there is refused with a reason, never quietly misread.
 */

export type Part =
  | { kind: 'text'; text: string; quoted: boolean }
  | { kind: 'variable'; name: string; quoted: boolean };

export interface Word {
  parts: Part[];
}

export interface Redirect {
  from: 'input' | 'output' | 'errors' | 'both';
  append: boolean;
  /** `2>&1` sends one stream where the other one goes. */
  to: Word | 'output' | 'errors';
}

export interface SimpleCommand {
  words: Word[];
  redirects: Redirect[];
  /** As it was typed. */
  source: string;
}

export interface Pipeline {
  /** Depends on how the pipeline before it ended. */
  when: 'always' | 'success' | 'failure';
  commands: SimpleCommand[];
}

export class ShellSyntaxError extends Error {}

const OPERATORS = '|&;<>()\n';
const SPACE = ' \t\r';

export function parse(source: string): Pipeline[] {
  return new Parser(source).parse();
}

class Parser {
  readonly #source: string;
  #at = 0;

  constructor(source: string) {
    this.#source = source;
  }

  parse(): Pipeline[] {
    const pipelines: Pipeline[] = [];
    let when: Pipeline['when'] = 'always';
    let operator: string | null = null;
    for (;;) {
      const commands = this.#readPipeline();
      if (commands) pipelines.push({ when, commands });
      else if (operator && operator !== ';' && operator !== '\n') throw new ShellSyntaxError(`There is no command after ${operator}.`);
      this.#skipSpace();
      operator = this.#readSeparator();
      if (operator === null) return pipelines;
      if (!commands && operator !== '\n') throw new ShellSyntaxError(`There is no command before ${operator}.`);
      when = operator === '&&' ? 'success' : operator === '||' ? 'failure' : 'always';
      if (when !== 'always') this.#skipLines();
    }
  }

  #readPipeline(): SimpleCommand[] | null {
    const commands: SimpleCommand[] = [];
    for (;;) {
      const command = this.#readCommand();
      if (!command) {
        if (commands.length === 0 && !this.#ahead('|', '||')) return null;
        throw new ShellSyntaxError(commands.length === 0 ? 'There is no command before |.' : 'There is no command after |.');
      }
      commands.push(command);
      if (!this.#ahead('|', '||')) return commands;
      this.#at++;
      this.#skipLines();
    }
  }

  #readCommand(): SimpleCommand | null {
    const words: Word[] = [];
    const redirects: Redirect[] = [];
    this.#skipSpace();
    const start = this.#at;
    let end = start;
    for (;;) {
      this.#skipSpace();
      const redirect = this.#readRedirect();
      if (redirect) {
        redirects.push(redirect);
      } else {
        const word = this.#readWord();
        if (!word) break;
        words.push(word);
      }
      end = this.#at;
    }
    if (words.length === 0 && redirects.length === 0) return null;
    return { words, redirects, source: this.#source.slice(start, end) };
  }

  #readSeparator(): string | null {
    const rest = this.#source.slice(this.#at, this.#at + 2);
    if (rest === '') return null;
    for (const operator of ['&&', '||', ';', '\n']) {
      if (!rest.startsWith(operator)) continue;
      this.#at += operator.length;
      return operator;
    }
    if (rest.startsWith('&')) {
      throw new ShellSyntaxError('Programs can’t run in the background here. To write the character &, put the text in quotes.');
    }
    throw new ShellSyntaxError(`${rest[0]} has a special meaning in a shell. Put the text in quotes to use it as it is.`);
  }

  #readRedirect(): Redirect | null {
    const match = /^([012&]?)(>>|>|<<?)(&([12]))?/.exec(this.#source.slice(this.#at, this.#at + 6));
    if (!match || (match[1] === '&' && match[2]!.startsWith('<'))) return null;
    const [all, stream, arrow, , other] = match;
    if (arrow === '<<') throw new ShellSyntaxError('Text can’t follow << here. Save it in a file and use < instead.');
    this.#at += all.length;
    const from = arrow === '<' ? 'input' : stream === '2' ? 'errors' : stream === '&' ? 'both' : 'output';
    if (other) return { from, append: false, to: other === '1' ? 'output' : 'errors' };
    this.#skipSpace();
    const to = this.#readWord();
    if (!to) throw new ShellSyntaxError(`There is no file name after ${arrow}.`);
    return { from, append: arrow === '>>', to };
  }

  #readWord(): Word | null {
    const source = this.#source;
    if (source[this.#at] === '#') {
      const end = source.indexOf('\n', this.#at);
      this.#at = end < 0 ? source.length : end;
      return null;
    }
    const parts: Part[] = [];
    const add = (text: string, quoted: boolean): void => {
      const last = parts.at(-1);
      if (last?.kind === 'text' && last.quoted === quoted) last.text += text;
      else parts.push({ kind: 'text', text, quoted });
    };
    while (this.#at < source.length) {
      const char = source[this.#at]!;
      if (SPACE.includes(char) || OPERATORS.includes(char)) break;
      this.#at++;
      if (char === "'") add(this.#readUntilQuote(), true);
      else if (char === '"') this.#readDoubleQuotes(parts, add);
      else if (char === '\\') {
        const next = source[this.#at];
        this.#at++;
        // A backslash at the end of a line continues it.
        if (next !== '\n') add(next ?? '\\', true);
      } else if (char === '$' || char === '`') this.#readVariable(char, false, parts, add);
      else add(char, false);
    }
    return parts.length > 0 ? { parts } : null;
  }

  #readUntilQuote(): string {
    const end = this.#source.indexOf("'", this.#at);
    if (end < 0) throw new ShellSyntaxError('A quote (\') is never closed. For an apostrophe, put the text in double quotes: "it\'s".');
    const text = this.#source.slice(this.#at, end);
    this.#at = end + 1;
    return text;
  }

  #readDoubleQuotes(parts: Part[], add: (text: string, quoted: boolean) => void): void {
    const source = this.#source;
    add('', true);
    for (;;) {
      const char = source[this.#at++];
      if (char === undefined) throw new ShellSyntaxError('A quote (") is never closed.');
      if (char === '"') return;
      if (char === '\\' && '"\\$`\n'.includes(source[this.#at] ?? ' ')) {
        const next = source[this.#at++]!;
        if (next !== '\n') add(next, true);
      } else if (char === '$' || char === '`') {
        this.#readVariable(char, true, parts, add);
      } else {
        add(char, true);
      }
    }
  }

  #readVariable(char: string, quoted: boolean, parts: Part[], add: (text: string, quoted: boolean) => void): void {
    if (char === '`' || this.#source[this.#at] === '(') {
      throw new ShellSyntaxError('The output of a command can’t be used inside another one here. Save it in a file with > instead.');
    }
    const match = /^(?:\{(\w+|\?)\}|([A-Za-z_]\w*|\?))/.exec(this.#source.slice(this.#at, this.#at + 100));
    if (!match) return add('$', quoted);
    this.#at += match[0].length;
    parts.push({ kind: 'variable', name: match[1] ?? match[2]!, quoted });
  }

  #skipSpace(): void {
    for (;;) {
      if (SPACE.includes(this.#source[this.#at] ?? 'x')) this.#at++;
      else if (this.#source.startsWith('\\\n', this.#at)) this.#at += 2;
      else return;
    }
  }

  #skipLines(): void {
    while ((SPACE + '\n').includes(this.#source[this.#at] ?? 'x')) this.#at++;
  }

  #ahead(operator: string, unless: string): boolean {
    return this.#source.startsWith(operator, this.#at) && !this.#source.startsWith(unless, this.#at);
  }
}
