import { useEffect, useState } from 'react';
import { breakpoints as projectBreakpoints } from '../app/engine';
import { runHandle, useRuns } from '../app/runs';
import type { DebugController, DebugFrame, DebugVariable } from '../runtime/types';
import { IconButton } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { EmptyState } from '../ui/layout';
import { basename } from '../vfs/paths';
import styles from './DebugView.module.css';
import { openFile, showPanel, useWorkspace } from './workspace';

type Scope = { name: string; variables: DebugVariable[] };

/** Where a paused program is, and what its variables hold. */
export function DebugView() {
  const run = useRuns((state) => state.runs.findLast((entry) => !entry.result && runHandle(entry.id)?.debug));
  const controller = run ? runHandle(run.id)?.debug : null;
  const breakpoints = useWorkspace((state) => state.breakpoints);

  useEffect(() => {
    controller?.setBreakpoints(projectBreakpoints());
  }, [controller, breakpoints]);

  if (!run || !controller) {
    return (
      <EmptyState title="No program is being debugged">
        Click next to a line number in a Python file to set a breakpoint, then run the file. It pauses there.
      </EmptyState>
    );
  }
  const { pause } = run;
  return (
    <div className={styles.view}>
      <div className={styles.controls} role="toolbar" aria-label="Debugger">
        <IconButton icon="continue" label="Continue" keys="F5" disabled={!pause} onClick={() => controller.resume()} />
        <IconButton icon="step-over" label="Next line" keys="F10" disabled={!pause} onClick={() => controller.stepOver()} />
        <IconButton icon="step-into" label="Into the function" keys="F11" disabled={!pause} onClick={() => controller.stepInto()} />
        <IconButton icon="step-out" label="Out of the function" keys="Shift+F11" disabled={!pause} onClick={() => controller.stepOut()} />
        <span role="status">
          {pause
            ? pause.reason === 'exception'
              ? `Paused by an error: ${pause.message ?? ''}`
              : `Paused at line ${pause.frames[0]?.line}`
            : 'Running'}
        </span>
        <button type="button" onClick={() => showPanel('terminal')}>
          Show the terminal
        </button>
      </div>
      {pause && <Paused key={`${pause.frames[0]?.id}.${pause.frames[0]?.line}`} frames={pause.frames} controller={controller} />}
    </div>
  );
}

function Paused({ frames, controller }: { frames: DebugFrame[]; controller: DebugController }) {
  const [frame, setFrame] = useState(frames[0]);
  const [scopes, setScopes] = useState<Scope[]>([]);
  const [expression, setExpression] = useState('');
  const [answers, setAnswers] = useState<{ expression: string; result: DebugVariable | string }[]>([]);

  useEffect(() => {
    if (!frame) return;
    openFile(frame.path, { location: { line: frame.line }, keepFocus: true });
    let alive = true;
    controller.scopes(frame.id).then(
      (next) => alive && setScopes(next),
      () => alive && setScopes([]),
    );
    return () => {
      alive = false;
    };
  }, [frame, controller]);

  // Only while paused: at other times these keys belong to the browser.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      const action = { F5: 'resume', F10: 'stepOver', F11: event.shiftKey ? 'stepOut' : 'stepInto' }[event.key];
      if (!action) return;
      event.preventDefault();
      event.stopPropagation();
      controller[action as 'resume' | 'stepOver' | 'stepInto' | 'stepOut']();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [controller]);

  const evaluate = async (): Promise<void> => {
    if (!frame || !expression.trim()) return;
    const asked = expression;
    setExpression('');
    const result = await controller.evaluate(asked, frame.id).catch((error: unknown) => String(error instanceof Error ? error.message : error));
    setAnswers((previous) => [...previous.slice(-30), { expression: asked, result }]);
  };

  return (
    <div className={styles.columns}>
      <section aria-label="Call stack">
        <h3>Call stack</h3>
        <ul>
          {frames.map((entry) => (
            <li key={entry.id}>
              <button type="button" aria-pressed={entry.id === frame?.id} onClick={() => setFrame(entry)}>
                <span className="truncate">{entry.name}</span>
                <small>
                  {basename(entry.path)}:{entry.line}
                </small>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section aria-label="Variables">
        {scopes.map((scope) => (
          <div key={scope.name}>
            <h3>{scope.name}</h3>
            {scope.variables.length === 0 && <p className={styles.none}>None</p>}
            {scope.variables.map((variable) => (
              <Variable key={variable.name} variable={variable} controller={controller} depth={0} />
            ))}
          </div>
        ))}
      </section>
      <section aria-label="Evaluate">
        <h3>Evaluate</h3>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void evaluate();
          }}
        >
          <input
            value={expression}
            onChange={(event) => setExpression(event.target.value)}
            placeholder="len(items) * 2"
            aria-label="Expression"
            autoComplete="off"
            spellCheck={false}
          />
        </form>
        {answers.map((answer, index) => (
          <div key={index} className={styles.answer}>
            <code>{answer.expression}</code>
            {typeof answer.result === 'string' ? (
              <p>{answer.result}</p>
            ) : (
              <Variable variable={{ ...answer.result, name: '' }} controller={controller} depth={0} />
            )}
          </div>
        ))}
      </section>
    </div>
  );
}

function Variable({ variable, controller, depth }: { variable: DebugVariable; controller: DebugController; depth: number }) {
  const [children, setChildren] = useState<DebugVariable[] | null>(null);
  const { name, type, value, ref } = variable;
  const toggle = (): void => {
    if (children) setChildren(null);
    else if (ref !== undefined) controller.children(ref).then(setChildren, () => setChildren([]));
  };
  return (
    <>
      <button
        type="button"
        className={styles.variable}
        style={{ paddingLeft: 4 + depth * 14 }}
        aria-expanded={ref === undefined ? undefined : children !== null}
        onClick={toggle}
      >
        <span>{ref !== undefined && <Icon name="chevron-right" size={12} />}</span>
        {name && <b>{name}</b>}
        <span className="truncate">{value}</span>
        <small>{type}</small>
      </button>
      {children?.map((child) => <Variable key={child.name} variable={child} controller={controller} depth={depth + 1} />)}
    </>
  );
}
