import { useLayoutEffect, useRef } from 'react';
import { runCommand } from '../app/commands';
import { runnable } from '../app/engine';
import { runProgram } from '../app/execute';
import { useProject } from '../app/project';
import { describeRun, moodOf, useRuns, type OutputItem, type RunRecord } from '../app/runs';
import { formatDuration } from '../app/runs';
import { plural } from '../app/text';
import { Wing } from '../brand/Wing';
import { Button, IconButton } from '../ui/Button';
import { EmptyState } from '../ui/layout';
import { ConsoleLine, LocationLink } from './ConsoleList';
import styles from './OutputView.module.css';
import { showPanel } from './workspace';

/** Every run by itself, with what it printed and how it ended. */
export function OutputView() {
  const runs = useRuns((state) => state.runs);
  const list = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const last = runs.at(-1);

  useLayoutEffect(() => {
    const element = list.current;
    if (element && following.current) element.scrollTop = element.scrollHeight;
  }, [runs]);
  // A new run is what someone wants to see, wherever they had scrolled to.
  useLayoutEffect(() => {
    following.current = true;
  }, [last?.id]);

  if (runs.length === 0) {
    return (
      <EmptyState
        title="Nothing has run yet"
        actions={
          <Button variant="primary" icon="play" onClick={() => runCommand('run.start')}>
            Run
          </Button>
        }
      >
        Every run gets its own entry here, with its output and how long it took.
      </EmptyState>
    );
  }
  return (
    <div
      ref={list}
      className={styles.list}
      onScroll={({ currentTarget: element }) => {
        following.current = element.scrollHeight - element.scrollTop - element.clientHeight < 40;
      }}
    >
      {runs.map((run) => (
        <Run key={run.id} run={run} />
      ))}
    </div>
  );
}

function Run({ run }: { run: RunRecord }) {
  const { fs } = useProject();
  const mood = moodOf(run);
  const canRepeat = run.result && fs.exists(run.entry) && runnable(run.entry);
  return (
    <article className={styles.run}>
      <header>
        <Wing mood={mood} />
        <strong className="truncate">{run.command}</strong>
        <span data-mood={mood}>{describeRun(run)}</span>
        {run.result && run.result.startupMs > 500 && <small>{formatDuration(run.result.startupMs)} to start</small>}
        <time dateTime={new Date(run.startedAt).toISOString()}>
          {new Date(run.startedAt).toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })}
        </time>
        {canRepeat && <IconButton icon="refresh" size={15} label="Run it again" onClick={() => void runProgram(run.entry)} />}
      </header>
      {run.shortened && <p className={styles.note}>Earlier output is not shown here. The terminal has more of it.</p>}
      <div role="log" className={styles.items}>
        {run.items.map((item, index) => (
          <Item key={index} item={item} />
        ))}
      </div>
      {run.waitingForInput && (
        <p className={styles.note}>
          The program waits for input.{' '}
          <button type="button" onClick={() => showPanel('terminal')}>
            Type it in the terminal
          </button>
        </p>
      )}
      {run.result?.message && <p className={styles.message}>{run.result.message}</p>}
    </article>
  );
}

function Item({ item }: { item: OutputItem }) {
  switch (item.kind) {
    case 'text':
      return (
        <pre className={styles.text} data-stream={item.stream}>
          {item.stream === 'stderr' ? <Linked text={item.text} /> : item.text}
        </pre>
      );
    case 'console':
      return <ConsoleLine message={item} />;
    case 'table':
      return (
        <p className={styles.note}>
          <code>{item.table.statement.split('\n')[0]!.slice(0, 90)}</code>{' '}
          {item.table.columns.length > 0
            ? plural(item.table.rowCount, 'row')
            : `${plural(item.table.rowsAffected ?? 0, 'row')} changed`}
        </p>
      );
    case 'image':
      return (
        <figure className={styles.image}>
          <img src={item.url} alt={item.title ?? 'Picture made by the program'} />
        </figure>
      );
    case 'files':
      return (
        <p className={styles.note}>
          {[
            item.written > 0 && `Wrote ${plural(item.written, 'file')}`,
            item.deleted > 0 && `${item.written > 0 ? 'deleted' : 'Deleted'} ${plural(item.deleted, 'file')}`,
          ]
            .filter(Boolean)
            .join(', ')}
        </p>
      );
  }
}

/** Places in error messages become links: `File "/main.py", line 3` and `/main.js:3:5`. */
function Linked({ text }: { text: string }) {
  const { fs } = useProject();
  const pattern = /File "([^"\n]+)", line (\d+)|((?:\/[\w.@+ -]+)+\.\w+):(\d+)(?::(\d+))?/g;
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const match of text.matchAll(pattern)) {
    const path = match[1] ?? match[3]!;
    if (!fs.exists(path)) continue;
    const line = Number(match[2] ?? match[4]);
    const column = match[5] ? Number(match[5]) : undefined;
    parts.push(text.slice(at, match.index), <LocationLink key={match.index} full location={{ path, line, column }} />);
    at = match.index + match[0].length;
  }
  return parts.length > 0 ? [...parts, text.slice(at)] : text;
}
