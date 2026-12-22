import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { getTerminal } from '../app/engine';
import { messageOf } from '../app/files';
import { countProblems, useProblemList } from '../app/problems';
import { clearRuns, useRuns } from '../app/runs';
import { Button, IconButton } from '../ui/Button';
import { Icon, type IconName } from '../ui/Icon';
import { EmptyState } from '../ui/layout';
import styles from './BottomPanel.module.css';
import { DebugView } from './DebugView';
import { OutputView } from './OutputView';
import { ProblemsView } from './ProblemsView';
import { ResultsView } from './ResultsView';
import { showPanel, togglePanel, useWorkspace, type PanelView } from './workspace';

const TABS: Record<PanelView, { label: string; icon: IconName }> = {
  terminal: { label: 'Terminal', icon: 'terminal' },
  output: { label: 'Output', icon: 'output' },
  problems: { label: 'Problems', icon: 'warning' },
  results: { label: 'SQL results', icon: 'table' },
  debug: { label: 'Debugger', icon: 'debug' },
};

export function BottomPanel() {
  const { view, maximized } = useWorkspace((state) => state.panel);
  const problems = useProblemList();
  const { errors } = countProblems(problems);
  const tables = useRuns((state) => {
    const last = state.runs.findLast((run) => run.runtime === 'sql');
    return last?.items.filter((item) => item.kind === 'table' && item.table.columns.length > 0).length ?? 0;
  });
  const paused = useRuns((state) => state.runs.some((run) => run.phase === 'paused' && !run.result));
  const counts: Partial<Record<PanelView, number>> = { problems: problems.length, results: tables };

  // Debugging comes to the front by itself, there is nothing to see before.
  useEffect(() => {
    if (paused) showPanel('debug');
  }, [paused]);
  const views = (Object.keys(TABS) as PanelView[]).filter((id) => id !== 'debug' || paused || view === 'debug');

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = views[(views.indexOf(view) + step + views.length) % views.length]!;
    showPanel(next);
    (event.currentTarget.children[views.indexOf(next)] as HTMLElement).focus();
  };

  return (
    <section className={styles.panel} aria-label="Bottom panel">
      <header className={styles.bar}>
        <div role="tablist" aria-label="Panels" className={styles.tabs} onKeyDown={onKeyDown}>
          {views.map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`panel-tab-${id}`}
              aria-selected={id === view}
              aria-controls="panel-content"
              tabIndex={id === view ? 0 : -1}
              onClick={() => showPanel(id)}
            >
              <Icon name={TABS[id].icon} size={15} />
              {TABS[id].label}
              {(counts[id] ?? 0) > 0 && (
                <span className={styles.count} data-errors={(id === 'problems' && errors > 0) || undefined}>
                  {counts[id]}
                </span>
              )}
            </button>
          ))}
        </div>
        <div className={styles.actions}>
          {view === 'terminal' && (
            <IconButton icon="clear" label="Clear the terminal" size={16} onClick={() => void getTerminal().then((terminal) => terminal.clear())} />
          )}
          {(view === 'output' || view === 'results') && (
            <IconButton icon="clear" label="Clear" size={16} onClick={clearRuns} />
          )}
          <IconButton
            icon={maximized ? 'chevron-down' : 'chevron-up'}
            label={maximized ? 'Back to normal height' : 'Fill the height'}
            size={16}
            onClick={() => useWorkspace.setState(({ panel }) => ({ panel: { ...panel, maximized: !maximized } }))}
          />
          <IconButton icon="close" label="Close the panel" keys="Ctrl+J" size={16} onClick={() => togglePanel()} />
        </div>
      </header>
      <div id="panel-content" role="tabpanel" aria-labelledby={`panel-tab-${view}`} className={styles.content}>
        {view === 'terminal' && <TerminalView />}
        {view === 'output' && <OutputView />}
        {view === 'problems' && <ProblemsView problems={problems} />}
        {view === 'results' && <ResultsView />}
        {view === 'debug' && <DebugView />}
      </div>
    </section>
  );
}

function TerminalView() {
  const holder = useRef<HTMLDivElement>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    let detach: (() => void) | undefined;
    const element = holder.current!;
    getTerminal().then(
      (terminal) => {
        if (!alive) return;
        terminal.attach(element);
        const observer = new ResizeObserver(() => terminal.fit());
        observer.observe(element);
        detach = () => {
          observer.disconnect();
          terminal.detach();
        };
      },
      (error: unknown) => alive && setProblem(messageOf(error)),
    );
    return () => {
      alive = false;
      detach?.();
    };
  }, []);

  return problem ? (
    <EmptyState title="The terminal could not start" actions={<Button onClick={() => location.reload()}>Reload</Button>}>
      {problem}
    </EmptyState>
  ) : (
    <div ref={holder} className={styles.terminal} />
  );
}
