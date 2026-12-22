import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import type { SourceLocation } from '../shared/types';
import type { LineMap } from './edits';
import { pathOf, SITE_ORIGIN } from './site';

interface Script {
  path: string;
  /** Null when the script runs exactly as written. */
  lines: LineMap | null;
  /** For TypeScript and JSX: from the translated code back to the file. */
  sourceMap: TraceMap | null;
}

/** Translates places the browser reports into places in the project's files. */
export class Positions {
  readonly #scripts = new Map<string, Script>();

  add(url: string, path: string, lines: LineMap | null, sourceMap: string | null = null): void {
    this.#scripts.set(url, { path, lines, sourceMap: sourceMap === null ? null : new TraceMap(sourceMap) });
  }

  /** Null for anything that isn't a file of the project. */
  locate(url: string, line: number, column: number): SourceLocation | null {
    const script = this.#scripts.get(url);
    if (!script) {
      const path = pathOf(url);
      return path === null ? null : { path, line, column };
    }
    const place = script.lines?.original(line, column) ?? { line, column };
    if (!script.sourceMap) return { path: script.path, ...place };
    const original = originalPositionFor(script.sourceMap, { line: place.line, column: Math.max(0, place.column - 1) });
    return original.line === null
      ? { path: script.path, line: place.line }
      : { path: script.path, line: original.line, column: original.column + 1 };
  }

  /** Translates every "address:line:column" in a stack trace or in logged text. */
  replaceIn(text: string): string {
    if (!text.includes(SITE_ORIGIN)) return text;
    return text.replace(ADDRESS, (match, url: string, line: string, column: string) => {
      const place = this.locate(url, Number(line), Number(column));
      return place ? `${place.path}:${place.line}${place.column ? `:${place.column}` : ''}` : match;
    });
  }
}

const ADDRESS = new RegExp(`(${SITE_ORIGIN.replace(/[/.]/g, '\\$&')}/[^\\s()]*?):(\\d{1,7}):(\\d{1,7})`, 'g');
