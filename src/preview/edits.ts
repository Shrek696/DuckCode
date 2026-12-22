/**
 * Changes a script without losing track of where everything was.
 *
 * Edits never add or remove line breaks. Lines therefore stay the same, and a
 * short list of anchors per line is enough to translate columns back.
 */
export interface Edit {
  start: number;
  end: number;
  text: string;
}

/** From here to the next anchor, both sides run in step. Columns count from 0. */
interface Anchor {
  generated: number;
  line: number;
  column: number;
}

export interface Position {
  line: number;
  column: number;
}

/** Translates positions of generated code. Lines and columns count from 1. */
export class LineMap {
  readonly #lines = new Map<number, Anchor[]>();

  add(generatedLine: number, generatedColumn: number, line: number, column: number): void {
    const anchor = { generated: generatedColumn - 1, line, column: column - 1 };
    const anchors = this.#lines.get(generatedLine);
    if (anchors) anchors.push(anchor);
    else this.#lines.set(generatedLine, [anchor]);
  }

  original(line: number, column: number): Position {
    const anchor = this.#lines.get(line)?.findLast((candidate) => candidate.generated <= column - 1);
    if (!anchor) return { line, column };
    return { line: anchor.line, column: anchor.column + (column - 1 - anchor.generated) + 1 };
  }
}

export interface EditedScript {
  code: string;
  lines: LineMap;
}

/**
 * Applies edits to a script that starts at `origin` in its file. The result is
 * padded with empty lines, so even untranslated line numbers are right.
 */
export function applyEdits(
  source: string,
  edits: Edit[],
  origin: Position = { line: 1, column: 1 },
  lines = new LineMap(),
): EditedScript {
  const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
  let code = '\n'.repeat(origin.line - 1);
  let copied = 0;
  let line = origin.line;
  let lineStart = 0;
  let generatedLineStart = code.length;
  /** What the original column is ahead by on the script's first line. */
  let offset = origin.column - 1;
  if (offset > 0) lines.add(line, 1, line, origin.column);

  const copyUntil = (end: number): void => {
    for (let at = source.indexOf('\n', copied); at >= 0 && at < end; at = source.indexOf('\n', at + 1)) {
      line++;
      generatedLineStart = code.length + (at + 1 - copied);
      lineStart = at + 1;
      offset = 0;
    }
    code += source.slice(copied, end);
    copied = end;
  };

  for (const { start, end, text } of sorted) {
    if (start < copied) continue; // Inside something that was replaced already.
    copyUntil(start);
    lines.add(line, code.length - generatedLineStart + 1, line, start - lineStart + offset + 1);
    const removed = source.slice(start, end);
    const breaks = removed.split('\n').length - 1;
    code += text;
    if (breaks > 0) {
      code += '\n'.repeat(breaks);
      line += breaks;
      lineStart = start + removed.lastIndexOf('\n') + 1;
      generatedLineStart = code.length;
      offset = 0;
    }
    copied = end;
    lines.add(line, code.length - generatedLineStart + 1, line, end - lineStart + offset + 1);
  }
  copyUntil(source.length);
  return { code, lines };
}

/** Where an offset is, counted like an editor does. */
export function positionAt(source: string, offset: number): Position {
  let line = 1;
  let lineStart = 0;
  for (let at = source.indexOf('\n'); at >= 0 && at < offset; at = source.indexOf('\n', at + 1)) {
    line++;
    lineStart = at + 1;
  }
  return { line, column: offset - lineStart + 1 };
}
