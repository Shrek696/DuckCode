import { useCallback, useEffect, useState } from 'react';
import { runCommand } from '../app/commands';
import { confirm } from '../app/dialogs';
import { runtimes } from '../app/engine';
import { fileName, messageOf } from '../app/files';
import { pickFiles, saveToDisk } from '../app/pick-files';
import { useProject } from '../app/project';
import { describeRun, useRuns } from '../app/runs';
import { formatBytes, plural } from '../app/text';
import type { SqlObject } from '../runtime/types';
import { Button, IconButton } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { EmptyState, Progress } from '../ui/layout';
import { toast } from '../ui/toast';
import { basename } from '../vfs/paths';
import styles from './ResultsView.module.css';
import { oneLine, ResultTableView } from './ResultTable';

/** Results of the last SQL run, next to what is in the database. */
export function ResultsView() {
  const run = useRuns((state) => state.runs.findLast((entry) => entry.runtime === 'sql'));
  const tables = (run?.items ?? []).flatMap((item) => (item.kind === 'table' ? [item.table] : []));
  const results = tables.filter((table) => table.columns.length > 0);
  const changes = tables.filter((table) => table.columns.length === 0);
  const errors = (run?.items ?? []).flatMap((item) => (item.kind === 'text' && item.stream === 'stderr' ? [item.text.trim()] : []));
  const changed = changes.reduce((sum, table) => sum + (table.rowsAffected ?? 0), 0);

  return (
    <div className={styles.view}>
      <div className={styles.results}>
        {!run ? (
          <EmptyState
            title="No query has run yet"
            actions={
              <Button variant="primary" icon="play" onClick={() => runCommand('run.start')}>
                Run
              </Button>
            }
          >
            Open an SQL file and run it. The rows appear here as tables you can sort, copy and save.
          </EmptyState>
        ) : (
          <>
            <p className={styles.summary} role="status">
              {describeRun(run)}
              {run.result && changes.length > 0 && (
                <span>
                  {plural(changes.length, 'other statement')}
                  {changed > 0 && `, ${plural(changed, 'row')} changed`}
                </span>
              )}
            </p>
            {run.progress && (
              <Progress label={run.progress.label} value={run.progress.total ? run.progress.loaded / run.progress.total : null} />
            )}
            {results.map((table, index) => (
              <ResultTableView key={`${run.id}.${index}`} table={table} />
            ))}
            {errors.map((message, index) => (
              <pre key={index} className={styles.error} role="alert">
                {message}
              </pre>
            ))}
            {run.result && results.length === 0 && errors.length === 0 && (
              <p className={styles.quiet}>
                {changes.length > 0 ? `Done. The last one was: ${oneLine(changes.at(-1)!.statement).slice(0, 120)}` : 'There was nothing to run in this file.'}
              </p>
            )}
          </>
        )}
      </div>
      <Database active={run !== undefined} />
    </div>
  );
}

/** Tables, views and their columns, with ways to bring a database in and out. */
function Database({ active }: { active: boolean }) {
  const { meta } = useProject();
  const [objects, setObjects] = useState<SqlObject[]>([]);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const bound = meta.settings.database;

  const refresh = useCallback(() => {
    // Asking for the schema starts SQLite, which nobody should pay for unasked.
    if (!active && !bound) return;
    runtimes().sql.schema().then(setObjects, () => setObjects([]));
  }, [active, bound]);
  useEffect(() => {
    refresh();
    return runtimes().sql.onChange(refresh);
  }, [refresh]);

  const importDatabase = async (): Promise<void> => {
    const [file] = await pickFiles({ accept: '.db,.sqlite,.sqlite3,.db3', multiple: false });
    if (!file) return;
    if (objects.length > 0) {
      const answer = await confirm({
        title: 'Replace the current database?',
        description: `Its ${plural(objects.length, 'table')} and all rows are replaced with ${file.name}.`,
        confirm: 'Replace database',
        danger: true,
      });
      if (answer !== 'confirm') return;
    }
    try {
      await runtimes().sql.importDatabase(new Uint8Array(await file.arrayBuffer()));
      toast({ tone: 'success', title: `Opened ${file.name}` });
      refresh();
    } catch (error) {
      toast({ tone: 'error', title: `${file.name} could not be opened`, detail: messageOf(error) });
    }
  };
  const exportDatabase = async (): Promise<void> => {
    try {
      const bytes = await runtimes().sql.exportDatabase();
      saveToDisk(`${bound ? basename(bound).replace(/\.\w+$/, '') : fileName(meta.name)}.sqlite`, bytes as BlobPart, 'application/vnd.sqlite3');
      toast({ tone: 'success', title: 'Database exported', detail: formatBytes(bytes.byteLength) });
    } catch (error) {
      toast({ tone: 'error', title: 'The database could not be exported', detail: messageOf(error) });
    }
  };
  const reset = async (): Promise<void> => {
    const answer = await confirm({
      title: 'Empty the database?',
      description: 'All tables and rows are removed. This can’t be undone.',
      confirm: 'Empty database',
      danger: true,
    });
    if (answer !== 'confirm') return;
    await runtimes().sql.resetDatabase();
    refresh();
  };

  return (
    <aside className={styles.database} aria-label="Database">
      <header>
        <strong className="truncate">{bound ? basename(bound) : 'Temporary database'}</strong>
        <IconButton icon="upload" size={16} label="Open a database file" onClick={() => void importDatabase()} />
        <IconButton icon="download" size={16} label="Export the database" disabled={objects.length === 0} onClick={() => void exportDatabase()} />
        <IconButton icon="trash" size={16} label="Empty the database" disabled={objects.length === 0} onClick={() => void reset()} />
      </header>
      {objects.length === 0 ? (
        <p>No tables yet.</p>
      ) : (
        <ul>
          {objects
            .filter((object) => object.type === 'table' || object.type === 'view')
            .map((object) => (
              <li key={object.name}>
                <button
                  type="button"
                  aria-expanded={open.has(object.name)}
                  onClick={() =>
                    setOpen((previous) => {
                      const next = new Set(previous);
                      if (!next.delete(object.name)) next.add(object.name);
                      return next;
                    })
                  }
                >
                  <Icon name="chevron-right" size={12} />
                  <Icon name={object.type === 'view' ? 'eye' : 'table'} size={15} />
                  <span className="truncate">{object.name}</span>
                  {object.rowCount !== null && <small>{object.rowCount.toLocaleString('en')}</small>}
                </button>
                {open.has(object.name) && (
                  <ul>
                    {object.columns.map((column) => (
                      <li key={column.name}>
                        <span className="truncate">{column.name}</span>
                        <small>
                          {[column.type.toLowerCase(), column.primaryKey && 'key'].filter(Boolean).join(', ')}
                        </small>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
        </ul>
      )}
    </aside>
  );
}
