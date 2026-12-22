import { create } from 'zustand';
import type { WingMood } from '../brand/Wing';
import type {
  ConsoleLevel,
  DebugPause,
  ResultTable,
  RunEvent,
  RunHandle,
  RunPhase,
  RunResult,
  RuntimeId,
} from '../runtime/types';
import type { SourceLocation } from '../shared/types';
import { addProblem, clearProblems } from './problems';

/** A structured record of every run, for the output panel and the status bar. */

export type OutputItem =
  | { kind: 'text'; stream: 'stdout' | 'stderr'; text: string }
  | { kind: 'console'; level: ConsoleLevel; text: string; location?: SourceLocation; count: number }
  | { kind: 'table'; table: ResultTable }
  | { kind: 'image'; url: string; title?: string }
  | { kind: 'files'; written: number; deleted: number };

export interface RunRecord {
  id: string;
  /** What was typed, or what a button typed. */
  command: string;
  runtime: RuntimeId;
  entry: string;
  startedAt: number;
  phase: RunPhase;
  detail?: string;
  progress?: { label: string; loaded: number; total: number | null };
  waitingForInput: boolean;
  /** Where the debugger has stopped the program. */
  pause?: DebugPause;
  items: OutputItem[];
  /** Early output was dropped to keep the panel fast. The terminal has it. */
  shortened: boolean;
  result?: RunResult;
}

const MAX_RUNS = 12;
const MAX_ITEMS = 2000;
const MAX_TEXT = 60_000;

export const useRuns = create<{ runs: readonly RunRecord[] }>(() => ({ runs: [] }));

const handles = new Map<string, RunHandle>();

/** Follows a run from start to end. */
export function trackRun(handle: RunHandle, command: string): void {
  const { id, request } = handle;
  handles.set(id, handle);
  clearProblems('run');
  const record: RunRecord = {
    id,
    command,
    runtime: request.runtime,
    entry: request.entry,
    startedAt: Date.now(),
    phase: 'starting',
    waitingForInput: false,
    items: [],
    shortened: false,
  };
  useRuns.setState(({ runs }) => {
    for (const old of runs.slice(0, -MAX_RUNS + 1)) releaseImages(old);
    return { runs: [...runs.slice(-MAX_RUNS + 1), record] };
  });

  // Programs can print thousands of lines a second. The screen gets them in
  // batches, once per frame.
  let queue: RunEvent[] = [];
  let scheduled = false;
  const flush = (): void => {
    scheduled = false;
    if (queue.length === 0) return;
    const events = queue;
    queue = [];
    update(id, (run) => events.reduce(apply, run));
  };
  handle.on((event) => {
    if (event.type === 'diagnostic') addProblem('run', event.diagnostic);
    queue.push(event);
    if (scheduled) return;
    scheduled = true;
    if (document.hidden) setTimeout(flush, 100);
    else requestAnimationFrame(flush);
  });
  void handle.done.then((result) => {
    flush();
    handles.delete(id);
    update(id, (run) => ({ ...run, result, waitingForInput: false, progress: undefined, pause: undefined }));
  });
}

export function runHandle(id: string): RunHandle | undefined {
  return handles.get(id);
}

function update(id: string, change: (run: RunRecord) => RunRecord): void {
  useRuns.setState(({ runs }) => ({ runs: runs.map((run) => (run.id === id ? change(run) : run)) }));
}

/** Pure, so the order of events is all that matters. */
export function apply(run: RunRecord, event: RunEvent): RunRecord {
  switch (event.type) {
    case 'phase':
      return { ...run, phase: event.phase, detail: event.detail, progress: undefined };
    case 'progress':
      return { ...run, progress: { label: event.label, loaded: event.loaded, total: event.total } };
    case 'stdout':
    case 'stderr': {
      // console.clear() in a program empties the terminal, and this record too.
      const text = event.text.slice(Math.max(0, event.text.lastIndexOf('\u001b[2J')));
      const cleared = text.length !== event.text.length || event.text.startsWith('\u001b[2J');
      const base = cleared ? { ...run, items: [], shortened: false } : run;
      const plain = stripAnsi(text);
      return { ...(plain ? add(base, { kind: 'text', stream: event.type, text: plain }) : base), waitingForInput: false };
    }
    case 'console':
      return add(run, {
        kind: 'console',
        level: event.level,
        text: stripAnsi(event.text),
        count: 1,
        ...(event.location && { location: event.location }),
      });
    case 'table':
      return add(run, { kind: 'table', table: event.table });
    case 'image':
      return add(run, {
        kind: 'image',
        url: URL.createObjectURL(new Blob([event.bytes as BlobPart], { type: event.mime })),
        ...(event.title && { title: event.title }),
      });
    case 'files':
      return add(run, {
        kind: 'files',
        written: event.changes.filter((change) => change.type === 'write').length,
        deleted: event.changes.filter((change) => change.type === 'delete').length,
      });
    case 'stdin-request':
      return { ...run, waitingForInput: true };
    case 'paused':
      return { ...run, phase: 'paused', pause: event.pause };
    case 'resumed':
      return { ...run, phase: 'running', pause: undefined };
    case 'diagnostic':
      return run;
  }
}

function add(run: RunRecord, item: OutputItem): RunRecord {
  const last = run.items.at(-1);
  if (item.kind === 'text' && last?.kind === 'text' && last.stream === item.stream) {
    const text = last.text + item.text;
    const kept = text.length > MAX_TEXT ? text.slice(text.indexOf('\n', text.length - MAX_TEXT) + 1) : text;
    return {
      ...run,
      items: [...run.items.slice(0, -1), { ...item, text: kept }],
      shortened: run.shortened || kept !== text,
    };
  }
  if (item.kind === 'console' && last?.kind === 'console' && last.text === item.text && last.level === item.level) {
    return { ...run, items: [...run.items.slice(0, -1), { ...last, count: last.count + 1 }] };
  }
  const items = [...run.items, item];
  return items.length > MAX_ITEMS
    ? { ...run, items: items.slice(-MAX_ITEMS + 200), shortened: true }
    : { ...run, items };
}

function releaseImages(run: RunRecord): void {
  for (const item of run.items) if (item.kind === 'image') URL.revokeObjectURL(item.url);
}

// Built from a string, because control characters don't belong in source code.
const ANSI = new RegExp('\\u001b(?:\\[[0-9;?]*[ -/]*[@-~]|\\][^\\u0007\\u001b]*(?:\\u0007|\\u001b\\\\)|[@-Z\\\\-_])', 'g');

export function stripAnsi(text: string): string {
  return text.includes('\u001b') ? text.replace(ANSI, '') : text;
}

export function clearRuns(): void {
  useRuns.setState(({ runs }) => {
    const running = runs.filter((run) => !run.result);
    for (const run of runs) if (run.result) releaseImages(run);
    return { runs: running.map((run) => ({ ...run, items: [] })) };
  });
}

export function resetRuns(): void {
  for (const run of useRuns.getState().runs) releaseImages(run);
  handles.clear();
  useRuns.setState({ runs: [] });
}

export const isRunning = (): boolean => useRuns.getState().runs.some((run) => !run.result);
export const useIsRunning = (): boolean => useRuns((state) => state.runs.some((run) => !run.result));
export const useLatestRun = (): RunRecord | undefined => useRuns((state) => state.runs.at(-1));

export function moodOf(run: RunRecord | undefined): WingMood {
  if (!run) return 'idle';
  if (!run.result) return 'running';
  if (run.result.reason === 'completed') return run.result.exitCode === 0 ? 'success' : 'failure';
  return run.result.reason === 'stopped' || run.result.reason === 'denied' ? 'stopped' : 'failure';
}

/** The detail names what a phase is about: "Python", or "numpy from cdn.jsdelivr.net". */
const PHASES: Record<RunPhase, (detail: string | undefined) => string> = {
  authorizing: () => 'Waiting for your permission',
  downloading: (detail) => `Downloading ${detail ?? 'the language'}`,
  starting: () => 'Starting',
  installing: (detail) => `Installing ${detail ?? 'packages'}`,
  compiling: (detail) => (detail ? `Compiling ${detail}` : 'Compiling'),
  running: () => 'Running',
  paused: () => 'Paused',
};

/** "Finished in 0.42 s", "Exited with code 1", "Downloading the runtime"... */
export function describeRun(run: RunRecord): string {
  if (!run.result) return run.waitingForInput ? 'Waiting for input' : PHASES[run.phase](run.detail);
  const { reason, exitCode, durationMs } = run.result;
  switch (reason) {
    case 'completed':
      return exitCode === 0 ? `Finished in ${formatDuration(durationMs)}` : `Exited with code ${exitCode}`;
    case 'error':
      return durationMs < 1000 ? 'Failed' : `Failed after ${formatDuration(durationMs)}`;
    case 'stopped':
      return 'Stopped';
    case 'timeout':
      return 'Stopped at the time limit';
    case 'output-limit':
      return 'Stopped at the output limit';
    case 'crashed':
      return 'Crashed';
    case 'unavailable':
      return 'Could not start';
    case 'denied':
      return 'Not started';
  }
}

export function formatDuration(ms: number): string {
  if (ms < 1) return 'under 1 ms';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
  const minutes = Math.floor(ms / 60_000);
  return `${minutes} min ${Math.round((ms % 60_000) / 1000)} s`;
}
