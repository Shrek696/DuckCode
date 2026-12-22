/**
 * How many cells a character takes. The line editor and xterm both ask here, so
 * they can't disagree about where the cursor is.
 *
 * Emoji made of several parts, such as families, flags and skin tones, count as
 * one character. xterm keeps a number between two characters for that: the
 * width, whether the character joined the one before, and what it was.
 */

const PLAIN = 0;
const EMOJI = 1;
/** An emoji followed by a zero width joiner: the next emoji belongs to it. */
const JOINER = 2;
/** The first half of a flag. */
const FLAG = 3;

const WIDE: [number, number][] = [
  [0x1100, 0x115f], [0x2329, 0x232a], [0x2e80, 0x303e], [0x3041, 0x33ff], [0x3400, 0x4dbf], [0x4e00, 0xa4cf],
  [0xa960, 0xa97f], [0xac00, 0xd7a3], [0xf900, 0xfaff], [0xfe10, 0xfe19], [0xfe30, 0xfe6f], [0xff01, 0xff60],
  [0xffe0, 0xffe6], [0x16fe0, 0x18dff], [0x1aff0, 0x1b2ff], [0x1f200, 0x1f265], [0x20000, 0x3fffd],
];
const ZERO_WIDTH = /^[\p{Mn}\p{Me}\p{Cf}\u1160-\u11ff]$/u;
const WIDE_EMOJI = /^\p{Emoji_Presentation}$/u;
const PICTOGRAPH = /^\p{Extended_Pictographic}$/u;

/** Width plus one, 0 while unknown. Programs print a lot, so nothing is worked out twice. */
const known = new Uint8Array(0x20000);

export function charWidth(code: number): 0 | 1 | 2 {
  if (code >= 0x20 && code < 0x7f) return 1;
  if (code < known.length && known[code]) return (known[code]! - 1) as 0 | 1 | 2;
  const width = measure(code);
  if (code < known.length) known[code] = width + 1;
  return width;
}

function measure(code: number): 0 | 1 | 2 {
  if (code < 0xa0) return 0;
  if (code === 0xad) return 1;
  const char = String.fromCodePoint(code);
  if (ZERO_WIDTH.test(char)) return 0;
  return WIDE_EMOJI.test(char) || WIDE.some(([from, to]) => code >= from && code <= to) ? 2 : 1;
}

const pack = (kind: number, width: number, join: boolean): number => (kind << 3) | (width << 1) | (join ? 1 : 0);
const widthOf = (properties: number): number => (properties >> 1) & 3;

/** The interface xterm wants from a provider of Unicode widths. */
export function charProperties(code: number, before: number): number {
  const width = charWidth(code);
  if (code < 0x300) return pack(PLAIN, width, false);
  const kind = before >> 3;
  const widthBefore = widthOf(before);
  const attached = widthBefore > 0;

  if (width === 0) {
    if (!attached) return pack(PLAIN, 0, false);
    if (code === 0x200d) return pack(kind === EMOJI ? JOINER : PLAIN, widthBefore, true);
    // "Show this as a picture": a heart, for example, becomes twice as wide.
    if (code === 0xfe0f && kind === EMOJI) return pack(EMOJI, 2, true);
    return pack(kind, widthBefore, true);
  }
  if (code >= 0x1f1e6 && code <= 0x1f1ff) return kind === FLAG ? pack(PLAIN, 2, true) : pack(FLAG, 2, false);
  if (code >= 0x1f3fb && code <= 0x1f3ff && kind === EMOJI) return pack(EMOJI, 2, true);
  if (code < 0x2000 || !PICTOGRAPH.test(String.fromCodePoint(code))) return pack(PLAIN, width, false);
  return kind === JOINER ? pack(EMOJI, 2, true) : pack(EMOJI, width, false);
}

/** Cells a text takes on one endless line. Without escape sequences. */
export function textWidth(text: string): number {
  let total = 0;
  let properties = 0;
  for (const char of text) {
    const before = properties;
    properties = charProperties(char.codePointAt(0)!, before);
    total += widthOf(properties) - (properties & 1 ? widthOf(before) : 0);
  }
  return total;
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** What a person sees as single characters. */
export function graphemes(text: string): string[] {
  // Far faster for ordinary text, and a line break after a return is the only exception in it.
  if (/^[\u0020-\u007e\n]*$/.test(text)) return [...text];
  return [...segmenter.segment(text)].map(({ segment }) => segment);
}

/** Cuts a text to a number of cells and marks the cut. */
export function truncate(text: string, width: number): string {
  if (textWidth(text) <= width) return text;
  let kept = '';
  let used = 0;
  for (const part of graphemes(text)) {
    const size = textWidth(part);
    if (used + size > width - 1) break;
    kept += part;
    used += size;
  }
  return width > 0 ? `${kept}…` : '';
}

export function pad(text: string, width: number, align: 'left' | 'right' = 'left'): string {
  const gap = ' '.repeat(Math.max(0, width - textWidth(text)));
  return align === 'left' ? text + gap : gap + text;
}
