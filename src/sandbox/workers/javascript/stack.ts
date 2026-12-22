import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import type { SourceLocation } from '../../../shared/types';

export interface RawFrame {
  name: string;
  url: string;
  line: number;
  column: number;
}

export interface Frame extends SourceLocation {
  name: string;
  column: number;
}

/**
 * Reads the stack formats of the three browser engines.
 *
 *   V8            "    at name (url:1:2)", "    at url:1:2", "    at async name (url:1:2)"
 *   SpiderMonkey  "name@url:1:2", "async*name@url:1:2"
 *   JavaScriptCore "name@url:1:2", "global code@url:1:2"
 */
export function parseStack(stack: string): RawFrame[] {
  const frames: RawFrame[] = [];
  for (const line of stack.split('\n')) {
    const v8 = /^\s*at (?:(.*?) \()?((?:[a-z-]+:)[^\s()]*|\/[^\s()]*):(\d+):(\d+)\)?$/.exec(line);
    const gecko = v8 ? null : /^(?:async\*|promise callback\*|setTimeout handler\*|setInterval handler\*)?(.*?)@(.+):(\d+):(\d+)$/.exec(line);
    const match = v8 ?? gecko;
    if (!match) continue;
    frames.push({ name: cleanName(match[1] ?? ''), url: match[2]!, line: Number(match[3]), column: Number(match[4]) });
  }
  return frames;
}

/** The same function gets a different label in every engine. */
function cleanName(name: string): string {
  const cleaned = name
    .replace(/^async /, '')
    .replace(/^(?:Object|Module)\.(?=<anonymous>|eval)/, '')
    .replace(/\/?<+$/, '')
    .replace(/^(?:global code|module code|eval code|anonymous|<anonymous>)$/, '');
  return cleaned === 'eval' ? '' : cleaned;
}

/** Translates positions in the bundle back to the project's files. */
export class StackMapper {
  readonly #bundleUrl: string;
  readonly #json: string;
  #map: TraceMap | null = null;

  constructor(bundleUrl: string, sourceMap: string) {
    this.#bundleUrl = bundleUrl;
    this.#json = sourceMap;
  }

  /** Null for frames that aren't the user's code, such as this file. */
  locate(frame: RawFrame): Frame | null {
    if (frame.url !== this.#bundleUrl) return null;
    this.#map ??= new TraceMap(this.#json);
    const position = originalPositionFor(this.#map, { line: frame.line, column: Math.max(0, frame.column - 1) });
    if (position.source === null) return null;
    return { name: frame.name, path: sourcePath(position.source), line: position.line, column: position.column + 1 };
  }

  frames(stack: string | undefined): Frame[] {
    return parseStack(stack ?? '')
      .map((frame) => this.locate(frame))
      .filter((frame) => frame !== null);
  }

  /** "TypeError: x is not a function\n    at run (/src/main.ts:3:5)", in every browser. */
  render(error: Error): string {
    const header = errorHeader(error);
    const lines = this.frames(typeof error.stack === 'string' ? error.stack : '').map(({ name, path, line, column }) =>
      name ? `    at ${name} (${path}:${line}:${column})` : `    at ${path}:${line}:${column}`,
    );
    return [header, ...lines].join('\n');
  }

  /** Bundle positions inside ordinary text, for programs that print `error.stack`. */
  replaceIn(text: string): string {
    if (!text.includes(this.#bundleUrl)) return text;
    const pattern = new RegExp(`${this.#bundleUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:(\\d+):(\\d+)`, 'g');
    return text.replace(pattern, (match, line: string, column: string) => {
      const frame = this.locate({ name: '', url: this.#bundleUrl, line: Number(line), column: Number(column) });
      return frame ? `${frame.path}:${frame.line}:${frame.column}` : match;
    });
  }
}

/** esbuild writes the namespace of virtual files in front: "project:/src/main.ts". */
function sourcePath(source: string): string {
  return source.replace(/^[a-z]+:(?=\/)/, '');
}

export function errorHeader(error: Error): string {
  let name = 'Error';
  let message = '';
  try {
    // A subclass without its own `name` is still more useful with its class name.
    const className = error.constructor?.name;
    name = String(error.name || 'Error');
    if (name === 'Error' && className && className !== 'Error') name = className;
    message = String(error.message ?? '');
  } catch {
    // A getter threw. The defaults will do.
  }
  return message === '' ? name : `${name}: ${message}`;
}
