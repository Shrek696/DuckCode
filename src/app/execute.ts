import type { TerminalSession } from '../terminal/types';
import { toast } from '../ui/toast';
import { basename, isWithin } from '../vfs/paths';
import { showPanel, useWorkspace } from '../workbench/workspace';
import { activeEditor, saveAll } from './editor-service';
import { currentTarget, getTerminal, runLimits, runnable, runtimes, showPage, stopPage, usePreview, useTerminalBusy } from './engine';
import { messageOf } from './files';
import { currentProject } from './project';
import { isRunning, trackRun, useIsRunning } from './runs';

/** What the two lenses in the title bar do. */

export async function run(): Promise<void> {
  const target = currentTarget();
  if (target.kind === 'none') {
    toast({ title: 'There is nothing to run', detail: target.reason });
    return;
  }
  if (target.kind === 'page') await showPage(target.path);
  else await runProgram(target.path);
}

/** Runs a file the way someone at the terminal would. */
export async function runProgram(path: string): Promise<void> {
  const runtime = runnable(path);
  if (!runtime) {
    const known = runtimes().forPath(path);
    const reason = known && !known.availability.ok ? known.availability.reason : `${basename(path)} can be edited here, but not run.`;
    toast({ tone: 'warning', title: 'This file can’t be run', detail: reason });
    return;
  }
  saveAll();
  // Results of a query belong in a table. Someone who watches the output keeps it.
  const { panel } = useWorkspace.getState();
  showPanel(runtime.id === 'sql' ? 'results' : panel.open && panel.view === 'output' ? 'output' : 'terminal');
  try {
    const terminal = await getTerminal();
    if (terminal.busy) await endCurrent(terminal);
    if (panel.view !== 'output' && runtime.id !== 'sql') terminal.focus();
    await terminal.execute(`${runtime.command} ${quote(relativeTo(terminal.cwd, path))}`);
  } catch (error) {
    toast({ tone: 'error', title: 'The program could not be started', detail: messageOf(error) });
  }
}

/** Runs the selected lines, or the line with the cursor. */
export function runSelection(): void {
  const editor = activeEditor();
  const model = editor?.getModel();
  const selection = editor?.getSelection();
  if (!editor || !model || !selection) return;
  const path = model.uri.path;
  const runtime = runnable(path);
  if (!runtime) return void toast({ title: 'This file can’t be run', detail: `${basename(path)} is for editing only.` });
  const code = selection.isEmpty() ? model.getLineContent(selection.startLineNumber).trim() : model.getValueInRange(selection);
  if (code.trim() === '') return;

  const { meta, fs } = currentProject();
  showPanel(runtime.id === 'sql' ? 'results' : 'output');
  const handle = runtimes().run({
    runtime: runtime.id,
    entry: path,
    code,
    files: fs.snapshot(),
    network: meta.settings.network,
    database: meta.settings.database,
    limits: runLimits(),
  });
  handle.on((event) => {
    if (event.type === 'files') fs.applyChanges(event.changes, 'runtime');
  });
  trackRun(handle, `Selection of ${basename(path)}`);
}

export async function stop(): Promise<void> {
  if (useTerminalBusy.getState().busy) (await getTerminal()).interrupt();
  // Runs that were not started from the terminal, and a safety net for those that were.
  runtimes().stopAll();
  await stopPage();
}

/** Is there anything the Stop lens could end? */
export function useCanStop(): boolean {
  const running = useIsRunning();
  const busy = useTerminalBusy((state) => state.busy);
  const page = usePreview((state) => state.state === 'loading' || state.state === 'ready' || state.state === 'unresponsive');
  return running || busy || page;
}

async function endCurrent(terminal: TerminalSession): Promise<void> {
  terminal.interrupt();
  if (!terminal.busy) return;
  await new Promise<void>((resolve) => {
    const giveUp = setTimeout(done, 4000);
    const unsubscribe = terminal.onBusy((busy) => {
      if (!busy) done();
    });
    function done(): void {
      clearTimeout(giveUp);
      unsubscribe();
      resolve();
    }
  });
}

export function relativeTo(cwd: string, path: string): string {
  if (cwd === '/') return path.slice(1);
  return isWithin(path, cwd) ? path.slice(cwd.length + 1) : path;
}

export function quote(path: string): string {
  return /^[\w./@%+=:,-]+$/.test(path) ? path : `"${path.replace(/(["\\$`])/g, '\\$1')}"`;
}

export { isRunning };
