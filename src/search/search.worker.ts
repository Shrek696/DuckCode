import { compileQuery, createPathFilter, MAX_MATCHES, replaceText, searchText, type FileMatches, type SearchQuery } from './engine';

/**
 * Keeps a copy of the project's text files and searches it. A regular
 * expression can run away and never return, which is why this isn't on the main
 * thread: the client ends the whole worker then.
 */
export type SearchCommand =
  | { type: 'sync'; reset: boolean; changed: [path: string, text: string][]; removed: string[] }
  | { type: 'search'; id: number; query: SearchQuery }
  | { type: 'replace'; id: number; query: SearchQuery; replacement: string; targets: [path: string, offsets: number[]][] };

export type SearchReply =
  | { type: 'found'; id: number; files: FileMatches[] }
  | { type: 'done'; id: number; files: number; matches: number; limited: boolean; ms: number }
  | { type: 'replaced'; id: number; files: [path: string, text: string][] }
  | { type: 'failed'; id: number; message: string };

const files = new Map<string, string>();
const BATCH_MS = 40;

const reply = (message: SearchReply): void => self.postMessage(message);

self.onmessage = ({ data }: MessageEvent<SearchCommand>) => {
  try {
    switch (data.type) {
      case 'sync':
        if (data.reset) files.clear();
        for (const path of data.removed) files.delete(path);
        for (const [path, text] of data.changed) files.set(path, text);
        return;
      case 'search':
        return search(data.id, data.query);
      case 'replace':
        return reply({
          type: 'replaced',
          id: data.id,
          files: data.targets.flatMap(([path, offsets]) => {
            const text = files.get(path);
            if (text === undefined) return [];
            const next = replaceText(text, data.query, data.replacement, new Set(offsets));
            return next === text ? [] : [[path, next] as [string, string]];
          }),
        });
    }
  } catch (error) {
    if (data.type !== 'sync') reply({ type: 'failed', id: data.id, message: explain(error) });
  }
};

function search(id: number, query: SearchQuery): void {
  const started = performance.now();
  const pattern = compileQuery(query);
  const wanted = createPathFilter(query);
  let batch: FileMatches[] = [];
  let sent = started;
  let total = 0;
  let count = 0;
  for (const [path, text] of files) {
    if (!wanted(path)) continue;
    const matches = searchText(text, pattern, Math.min(1000, MAX_MATCHES - total));
    if (matches.length > 0) {
      batch.push({ path, matches });
      total += matches.length;
      count++;
    }
    if (performance.now() - sent > BATCH_MS && batch.length > 0) {
      reply({ type: 'found', id, files: batch });
      batch = [];
      sent = performance.now();
    }
    if (total >= MAX_MATCHES) break;
  }
  if (batch.length > 0) reply({ type: 'found', id, files: batch });
  reply({ type: 'done', id, files: count, matches: total, limited: total >= MAX_MATCHES, ms: performance.now() - started });
}

function explain(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  // "Invalid regular expression: /(/gm: Unterminated group" → the useful half
  return message.replace(/^Invalid regular expression:\s*(?:\/.*\/[a-z]*:\s*)?/s, '');
}
