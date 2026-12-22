/** Longer lines are cut, a terminal would only wrap them. */
const MAX_LINE = 200;

/**
 * An error together with the line it is about, the way compilers print it:
 *
 *   /main.js:2:14: error: Unexpected ";"
 *     2 | const a = b +;
 *       |              ~
 *
 * `where` is the part before "error". Columns count from 1.
 */
export function excerpt(
  where: string,
  message: string,
  { line, column, endColumn }: { line: number; column: number; endColumn: number },
  lineText: string,
): string {
  const gutter = String(line);
  const text = lineText.slice(0, MAX_LINE);
  // Tabs keep their width in the marker line, so the marker stays in place.
  const lead = text.slice(0, column - 1).replace(/[^\t]/g, ' ');
  const marker = '~'.repeat(Math.max(1, Math.min(endColumn - column, text.length - column + 1)));
  return [`${where}: error: ${message}`, `  ${gutter} | ${text}`, `  ${' '.repeat(gutter.length)} | ${lead}${marker}`].join('\n');
}
