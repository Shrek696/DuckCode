/**
 * Finds "wbts" in "src/workbench/tabs.ts". Higher scores are better matches:
 * consecutive letters, starts of words and hits in the file name count more.
 */
export interface FuzzyMatch {
  score: number;
  /** Positions of the matched characters, for highlighting. */
  positions: number[];
}

const SEPARATORS = new Set(['/', '\\', '_', '-', '.', ' ', ':']);

export function fuzzyMatch(query: string, text: string): FuzzyMatch | null {
  const wanted = query.replace(/\s+/g, '').toLowerCase();
  if (wanted === '') return { score: 0, positions: [] };
  if (wanted.length > text.length) return null;
  const lower = text.toLowerCase();

  // Matching from the end finds the last, usually most specific, occurrence.
  const backwards = matchBackwards(wanted, lower);
  if (!backwards) return null;
  const candidates = [findWhole(wanted, lower, text), toMatch(backwards, text), toMatch(matchForwards(wanted, lower)!, text)];
  return candidates.reduce((best, candidate) => (candidate && candidate.score > (best?.score ?? -Infinity) ? candidate : best), null);
}

/** The query as one piece. Worth more at the start of a word, most as the whole name. */
function findWhole(wanted: string, lower: string, text: string): FuzzyMatch | null {
  const name = lower.lastIndexOf('/') + 1;
  let at = lower.indexOf(wanted, name);
  if (at < 0) at = lower.indexOf(wanted);
  if (at < 0) return null;
  const { positions, score } = toMatch(Array.from(wanted, (_, index) => at + index), text);
  const bonus = at === name ? 60 : isStart(text, at) ? 35 : 0;
  const complete = at === name && lower.length - name === wanted.length;
  return { positions, score: score + bonus + (complete ? 40 : 0) };
}

function toMatch(positions: number[], text: string): FuzzyMatch {
  return { positions, score: scoreOf(positions, text) };
}

function matchForwards(wanted: string, lower: string): number[] | null {
  const positions: number[] = [];
  let at = 0;
  for (const letter of wanted) {
    at = lower.indexOf(letter, at);
    if (at < 0) return null;
    positions.push(at++);
  }
  return positions;
}

function matchBackwards(wanted: string, lower: string): number[] | null {
  const positions: number[] = [];
  let at = lower.length - 1;
  for (let index = wanted.length - 1; index >= 0; index--) {
    at = lower.lastIndexOf(wanted[index]!, at);
    if (at < 0) return null;
    positions.unshift(at--);
    if (at < 0 && index > 0) return null;
  }
  return positions;
}

function scoreOf(positions: number[], text: string): number {
  const name = text.lastIndexOf('/') + 1;
  let score = 0;
  positions.forEach((position, index) => {
    score += 4;
    if (position >= name) score += 4;
    if (isStart(text, position)) score += 8;
    if (index > 0) {
      const gap = position - positions[index - 1]! - 1;
      score += gap === 0 ? 9 : -Math.min(gap, 6);
    }
  });
  return score - (text.length - positions.length) * 0.1;
}

function isStart(text: string, at: number): boolean {
  if (at === 0) return true;
  const before = text[at - 1]!;
  const here = text[at]!;
  return SEPARATORS.has(before) || (/[a-z0-9]/.test(before) && /[A-Z]/.test(here));
}

/** The best matches first. Without a query everything stays in place. */
export function fuzzyFilter<T>(
  query: string,
  items: readonly T[],
  textOf: (item: T) => string,
  limit = 200,
): { item: T; match: FuzzyMatch }[] {
  if (query.trim() === '') return items.slice(0, limit).map((item) => ({ item, match: { score: 0, positions: [] } }));
  return items
    .flatMap((item) => {
      const match = fuzzyMatch(query, textOf(item));
      return match ? [{ item, match }] : [];
    })
    .sort((a, b) => b.match.score - a.match.score)
    .slice(0, limit);
}
