/**
 * Stands between programs and the terminal.
 *
 * A terminal obeys what it is sent: escape sequences can write to the clipboard,
 * rename windows, or ask questions whose answers arrive as if somebody had typed
 * them. Programs, and files that are only shown, get colours and simple cursor
 * movement. Everything else is taken out.
 */

/** Everything that isn't text, a tab, a line feed or a return. */
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;
const MOVEMENT = new Set('ABCDEFGHJKPX@`adefs');
/** More than any screen is wide or high. Keeps loops inside the terminal short. */
const MAX_COUNT = 999;
const MAX_SEQUENCE = 200;
const CLEAR = '\u001b[0m\u001b[H\u001b[2J\u001b[3J';

type Step = { end: number; text: string } | 'unfinished';

export class SequenceFilter {
  /** The start of a sequence that was cut in two. */
  #rest = '';
  /** Inside a sequence that carries text, which is dropped until it ends. */
  #skipping: 'line' | 'string' | null = null;

  push(chunk: string): string {
    const data = this.#rest + chunk;
    this.#rest = '';
    let out = '';
    let at = 0;
    while (at < data.length) {
      if (this.#skipping) {
        at = this.#skip(data, at);
        continue;
      }
      CONTROL.lastIndex = at;
      const next = CONTROL.exec(data)?.index ?? data.length;
      out += data.slice(at, next);
      at = next;
      if (at === data.length) break;
      const step = this.#read(data, at);
      if (step === 'unfinished') {
        this.#rest = data.slice(at);
        break;
      }
      out += step.text;
      at = step.end;
    }
    return out;
  }

  /** Forgets whatever was left open, for the next program. */
  reset(): void {
    this.#rest = '';
    this.#skipping = null;
  }

  #read(data: string, at: number): Step {
    const code = data.charCodeAt(at);
    switch (code) {
      case 0x08:
        return { end: at + 1, text: '\b' };
      case 0x0b:
      case 0x0c:
      case 0x85:
        return { end: at + 1, text: '\n' };
      case 0x1b:
        return this.#readEscape(data, at);
      case 0x9b:
        return readControl(data, at + 1);
      case 0x9d:
        return this.#startSkipping('line', at + 1);
      case 0x90:
      case 0x98:
      case 0x9e:
      case 0x9f:
        return this.#startSkipping('string', at + 1);
      default:
        return { end: at + 1, text: '' };
    }
  }

  #readEscape(data: string, at: number): Step {
    const kind = data[at + 1];
    if (kind === undefined) return 'unfinished';
    if (kind === '[') return readControl(data, at + 2);
    if (kind === ']') return this.#startSkipping('line', at + 2);
    if ('PX^_'.includes(kind)) return this.#startSkipping('string', at + 2);
    if (kind === '7' || kind === '8') return { end: at + 2, text: `\u001b${kind}` };
    // A full reset would also switch off what the shell needs. Its visible half is enough.
    if (kind === 'c') return { end: at + 2, text: CLEAR };
    let end = at + 1;
    while (data[end] !== undefined && data[end]! >= ' ' && data[end]! <= '/') end++;
    if (end === data.length) return 'unfinished';
    const code = data.charCodeAt(end);
    return { end: code >= 0x30 && code <= 0x7e ? end + 1 : end, text: '' };
  }

  #startSkipping(kind: 'line' | 'string', end: number): Step {
    this.#skipping = kind;
    return { end, text: '' };
  }

  #skip(data: string, from: number): number {
    // A title or a link never holds a line break. One that does was cut off.
    const stop = this.#skipping === 'line' ? /[\u0007\u009c\u0018\u001a\n]|\u001b/g : /[\u009c\u0018\u001a]|\u001b/g;
    stop.lastIndex = from;
    const match = stop.exec(data);
    if (!match) return data.length;
    if (match[0] !== '\u001b') {
      this.#skipping = null;
      return match[0] === '\n' ? match.index : match.index + 1;
    }
    if (match.index + 1 === data.length) {
      this.#rest = '\u001b';
      return data.length;
    }
    this.#skipping = null;
    // ESC \ ends it. Any other escape ends it too, and counts by itself.
    return data[match.index + 1] === '\\' ? match.index + 2 : match.index;
  }
}

/** The part of "ESC [ 1 ; 31 m" after the bracket. */
function readControl(data: string, from: number): Step {
  let end = from;
  while (end < data.length && data[end]! >= ' ' && data[end]! <= '?') end++;
  if (end - from > MAX_SEQUENCE) return { end, text: '' };
  if (end === data.length) return 'unfinished';
  const final = data[end]!;
  if (final < '@' || final > '~') return { end, text: '' };
  const parameters = data.slice(from, end);
  return { end: end + 1, text: allowed(parameters, final) ? `\u001b[${final === 'm' ? parameters : clamp(parameters)}${final}` : '' };
}

function allowed(parameters: string, final: string): boolean {
  if (final === 'm') return /^[\d;:]*$/.test(parameters);
  if (final === 'h' || final === 'l') return parameters === '?25';
  if (final === 's' || final === 'u') return parameters === '';
  return MOVEMENT.has(final) && /^[\d;]*$/.test(parameters);
}

function clamp(parameters: string): string {
  return parameters.replace(/\d+/g, (digits) => (parameters === '?25' ? digits : String(Math.min(Number(digits), MAX_COUNT))));
}

const SEQUENCE = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|[ -/]*[0-~])/g;

export function stripAnsi(text: string): string {
  return text.includes('\u001b') ? text.replace(SEQUENCE, '') : text;
}
