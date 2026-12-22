/**
 * The same text twice: plain for the Output panel, and with ANSI colours for
 * the terminal. Building both at once means values are only walked once, and
 * line breaks can be decided by the length of the plain text.
 */
export interface Styled {
  plain: string;
  ansi: string;
}

const CODES = {
  number: [33, 39],
  bigint: [33, 39],
  boolean: [33, 39],
  string: [32, 39],
  symbol: [32, 39],
  undefined: [90, 39],
  null: [1, 22],
  date: [35, 39],
  regexp: [31, 39],
  special: [36, 39],
  module: [4, 24],
  dim: [90, 39],
} as const;

export type Style = keyof typeof CODES;

export function text(plain: string): Styled {
  return { plain, ansi: plain };
}

export function paint(style: Style, plain: string): Styled {
  const [open, close] = CODES[style];
  return { plain, ansi: `\u001b[${open}m${plain}\u001b[${close}m` };
}

export function concat(...parts: (Styled | string)[]): Styled {
  let plain = '';
  let ansi = '';
  for (const part of parts) {
    plain += typeof part === 'string' ? part : part.plain;
    ansi += typeof part === 'string' ? part : part.ansi;
  }
  return { plain, ansi };
}

export function join(parts: Styled[], separator: string): Styled {
  return {
    plain: parts.map((part) => part.plain).join(separator),
    ansi: parts.map((part) => part.ansi).join(separator),
  };
}

/** Pads by what is visible, not by the length of the escape codes. */
export function pad(part: Styled, width: number, side: 'start' | 'end'): Styled {
  const space = ' '.repeat(Math.max(0, width - part.plain.length));
  return side === 'start' ? concat(space, part) : concat(part, space);
}

export function mapText(part: Styled, change: (text: string) => string): Styled {
  return { plain: change(part.plain), ansi: change(part.ansi) };
}
