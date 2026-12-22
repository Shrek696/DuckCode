import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onSearchRequest } from '../app/commands';
import { confirm } from '../app/dialogs';
import { openDocuments, saveAll } from '../app/editor-service';
import { messageOf } from '../app/files';
import { onProjectClose, useFiles, useProjectStore } from '../app/project';
import { plural } from '../app/text';
import { SearchClient } from '../search/client';
import type { FileMatches, SearchMatch, SearchQuery } from '../search/engine';
import { Button, IconButton } from '../ui/Button';
import { TextField } from '../ui/fields';
import { FileIcon } from '../ui/FileIcon';
import { Icon } from '../ui/Icon';
import { toast } from '../ui/toast';
import { useVirtualRows } from '../ui/virtual';
import { basename, dirname } from '../vfs/paths';
import { createBackup } from '../vfs/projects';
import styles from './SearchView.module.css';
import { SideHeader } from './SideHeader';
import { openFile } from './workspace';

const ROW = 25;
const DELAY = 180;

const EMPTY: SearchQuery = { text: '', caseSensitive: false, wholeWord: false, regex: false, include: '', exclude: '' };

/** Outlives the view, so the search is still there after looking at the files. */
let remembered = { query: EMPTY, replacement: '', replacing: false, filters: false };
let client: SearchClient | null = null;

function getClient(): SearchClient {
  if (!client) {
    client = new SearchClient(useProjectStore.getState().fs!);
    onProjectClose(() => {
      client?.dispose();
      client = null;
      remembered = { ...remembered, query: EMPTY, replacement: '' };
    });
  }
  return client;
}

type Row = { kind: 'file'; file: FileMatches } | { kind: 'match'; path: string; match: SearchMatch };
type Summary = { files: number; matches: number; limited: boolean; ms: number };

export function SearchView() {
  const fs = useFiles();
  const [query, setQuery] = useState(remembered.query);
  const [replacement, setReplacement] = useState(remembered.replacement);
  const [replacing, setReplacing] = useState(remembered.replacing);
  const [filters, setFilters] = useState(remembered.filters);
  const [results, setResults] = useState<FileMatches[]>([]);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [summary, setSummary] = useState<Summary | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  remembered = { query, replacement, replacing, filters };

  const search = useCallback((wanted: SearchQuery) => {
    if (wanted.text === '') {
      getClient().cancel();
      setResults([]);
      setSummary(null);
      setProblem(null);
      return;
    }
    // The old results stay until the first new ones arrive, so nothing flickers.
    let fresh = true;
    getClient().search(wanted, {
      found: (files) => {
        setResults((previous) => (fresh ? files : [...previous, ...files]));
        fresh = false;
        setProblem(null);
      },
      done: (result) => {
        if (fresh) setResults([]);
        setSummary(result);
        setProblem(null);
      },
      failed: (message) => {
        setProblem(message);
        setResults([]);
        setSummary(null);
      },
    });
  }, []);

  // Runs again when the query or a file changes.
  useEffect(() => {
    const timer = setTimeout(() => search(query), DELAY);
    return () => clearTimeout(timer);
  }, [query, fs.version, search]);

  useEffect(
    () =>
      onSearchRequest((replace, text) => {
        setReplacing(replace);
        if (text) setQuery((previous) => ({ ...previous, text }));
        field.current?.focus();
        field.current?.select();
      }),
    [],
  );
  useEffect(() => field.current?.focus(), []);

  const change = (patch: Partial<SearchQuery>): void => setQuery((previous) => ({ ...previous, ...patch }));

  const rows = useMemo(
    () =>
      results.flatMap((file): Row[] => [
        { kind: 'file', file },
        ...(closed.has(file.path) ? [] : file.matches.map((match): Row => ({ kind: 'match', path: file.path, match }))),
      ]),
    [results, closed],
  );
  const list = useVirtualRows(rows.length, ROW);

  const replace = async (targets: [string, number[]][], ask: boolean): Promise<void> => {
    const count = targets.reduce((sum, [, offsets]) => sum + offsets.length, 0);
    if (ask) {
      const answer = await confirm({
        title: `Replace ${plural(count, 'match', 'matches')} in ${plural(targets.length, 'file')}?`,
        description: `“${query.text}” becomes ${replacement === '' ? 'nothing' : `“${replacement}”`}. A backup of the project is made first.`,
        confirm: 'Replace all',
      });
      if (answer !== 'confirm') return;
    }
    // Positions come from the saved files, so unsaved edits have to be in them.
    if (targets.some(([path]) => openDocuments()?.isDirty(path))) {
      saveAll();
      toast({ title: 'The files were saved first', detail: 'Check the matches and replace again.' });
      return;
    }
    try {
      const changed = await getClient().replace(query, replacement, targets);
      if (ask) await createBackup(fs, 'Before replacing in files', true);
      fs.batch(() => {
        for (const [path, text] of changed) fs.writeFile(path, text);
      });
      if (ask) toast({ tone: 'success', title: `Replaced ${plural(count, 'match', 'matches')}` });
    } catch (error) {
      toast({ tone: 'error', title: 'Nothing was replaced', detail: messageOf(error) });
    }
  };
  const all = (file: FileMatches): [string, number[]] => [file.path, file.matches.map((match) => match.offset)];

  const flag = (name: 'caseSensitive' | 'wholeWord' | 'regex', icon: 'match-case' | 'whole-word' | 'regex', label: string, keys: string) => (
    <IconButton icon={icon} label={label} keys={keys} size={17} active={query[name]} onClick={() => change({ [name]: !query[name] })} />
  );

  return (
    <div
      className={styles.view}
      data-own-keys=""
      onKeyDown={(event) => {
        const name = event.altKey ? ({ c: 'caseSensitive', w: 'wholeWord', r: 'regex' } as const)[event.key.toLowerCase()] : undefined;
        if (!name) return;
        event.preventDefault();
        change({ [name]: !query[name] });
      }}
    >
      <SideHeader title="Search">
        <IconButton icon="replace" label="Replace" keys="Ctrl+Shift+H" active={replacing} onClick={() => setReplacing(!replacing)} />
        <IconButton icon="filter" label="Choose files" active={filters} onClick={() => setFilters(!filters)} />
        <IconButton
          icon="collapse-all"
          label="Close all files"
          onClick={() => setClosed((previous) => (previous.size > 0 ? new Set() : new Set(results.map((file) => file.path))))}
        />
      </SideHeader>
      <div className={styles.fields}>
        <TextField
          ref={field}
          label="Search in all files"
          hideLabel
          placeholder="Search in all files"
          value={query.text}
          onChange={(text) => change({ text })}
          error={problem}
          trailing={
            <>
              {flag('caseSensitive', 'match-case', 'Upper and lower case matter', 'Alt+C')}
              {flag('wholeWord', 'whole-word', 'Whole words only', 'Alt+W')}
              {flag('regex', 'regex', 'Regular expression', 'Alt+R')}
            </>
          }
        />
        {replacing && (
          <div className={styles.replace}>
            <TextField
              label="Replace with"
              hideLabel
              placeholder="Replace with"
              value={replacement}
              onChange={setReplacement}
            />
            <Button size="sm" disabled={results.length === 0} onClick={() => replace(results.map(all), true)}>
              Replace all
            </Button>
          </div>
        )}
        {filters && (
          <>
            <TextField label="Only in" value={query.include} placeholder="src, *.py" onChange={(include) => change({ include })} />
            <TextField label="Not in" value={query.exclude} placeholder="tests, *.min.js" onChange={(exclude) => change({ exclude })} />
          </>
        )}
      </div>

      <p className={styles.summary} role="status">
        {summary &&
          (summary.matches === 0
            ? 'Nothing found'
            : `${summary.limited ? 'The first ' : ''}${plural(summary.matches, 'match', 'matches')} in ${plural(summary.files, 'file')}`)}
      </p>

      <div ref={list.scroller} className={styles.results}>
        <div style={{ height: list.height }}>
          <div style={{ transform: `translateY(${list.offset}px)` }}>
            {rows.slice(list.start, list.end).map((row) =>
              row.kind === 'file' ? (
                <div key={row.file.path} className={styles.file}>
                  <button
                    type="button"
                    aria-expanded={!closed.has(row.file.path)}
                    onClick={() =>
                      setClosed((previous) => {
                        const next = new Set(previous);
                        if (!next.delete(row.file.path)) next.add(row.file.path);
                        return next;
                      })
                    }
                  >
                    <Icon name="chevron-right" size={13} />
                    <FileIcon path={row.file.path} size={16} />
                    <strong className="truncate">{basename(row.file.path)}</strong>
                    <small className="truncate">{dirname(row.file.path).slice(1)}</small>
                    <span>{row.file.matches.length}</span>
                  </button>
                  {replacing && (
                    <IconButton icon="replace" label="Replace in this file" size={15} onClick={() => replace([all(row.file)], false)} />
                  )}
                </div>
              ) : (
                <div key={`${row.path}:${row.match.offset}`} className={styles.match}>
                  <button
                    type="button"
                    onClick={() =>
                      openFile(row.path, {
                        temporary: true,
                        location: { line: row.match.line, column: row.match.column, endLine: row.match.line, endColumn: row.match.column + row.match.previewLength },
                      })
                    }
                  >
                    <Preview match={row.match} replacement={replacing && !query.regex ? replacement : null} />
                    <span>{row.match.line}</span>
                  </button>
                  {replacing && (
                    <IconButton
                      icon="replace"
                      label="Replace this match"
                      size={15}
                      onClick={() => replace([[row.path, [row.match.offset]]], false)}
                    />
                  )}
                </div>
              ),
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Preview({ match, replacement }: { match: SearchMatch; replacement: string | null }) {
  const { preview, previewStart: start, previewLength: length } = match;
  return (
    <code className="truncate">
      {preview.slice(0, start)}
      {replacement === null ? (
        <mark>{preview.slice(start, start + length)}</mark>
      ) : (
        <>
          <del>{preview.slice(start, start + length)}</del>
          <ins>{replacement}</ins>
        </>
      )}
      {preview.slice(start + length)}
    </code>
  );
}
