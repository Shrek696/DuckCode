import { readZip, writeZip } from '../../src/archive';
import { createRuntimeManager } from '../../src/runtime';
import * as pip from '../../src/runtime/pip';
import type { DebugController, DebugVariable, RunEvent, RunRequest, RunResult } from '../../src/runtime/types';
import type { FileContent, FileSnapshot } from '../../src/shared/types';
import { MemoryFs } from '../../src/vfs/memory-fs';
import { openTerminal } from './terminal';
import { preview } from './preview';

/**
 * A page without any interface that exposes the engine room to the browser
 * tests. It is built like the real app, with the same plugins and policies.
 */
const manager = createRuntimeManager();

export interface RunOutcome {
  result: RunResult;
  events: RunEvent[];
  stdout: string;
  stderr: string;
  /** Text of all console events, one per line. */
  console: string;
  /** The project afterwards. Bytes as a list of numbers. */
  files: Record<string, string | number[]>;
}

export type SimpleRequest = Omit<RunRequest, 'files'> & { files: Record<string, FileContent> };

function snapshot(files: Record<string, FileContent>): FileSnapshot {
  const dirs = new Set<string>();
  for (const path of Object.keys(files)) {
    for (let end = path.lastIndexOf('/'); end > 0; end = path.lastIndexOf('/', end - 1)) dirs.add(path.slice(0, end));
  }
  return { files: Object.entries(files).map(([path, content]) => ({ path, content })), dirs: [...dirs].sort() };
}

async function run(
  request: SimpleRequest,
  { stopAfterMs, input = [] }: { stopAfterMs?: number; input?: string[] } = {},
): Promise<RunOutcome> {
  const project = new MemoryFs('test', snapshot(request.files));
  const handle = manager.run({ ...request, files: project.snapshot() });
  const events: RunEvent[] = [];
  const answers = [...input];
  handle.on((event) => {
    events.push(event);
    if (event.type === 'files') project.applyChanges(event.changes);
    if (event.type === 'stdin-request') {
      const answer = answers.shift();
      if (answer === undefined) handle.closeStdin();
      else handle.write(answer);
    }
    if (stopAfterMs !== undefined && event.type === 'phase' && event.phase === 'running') {
      setTimeout(() => handle.stop(), stopAfterMs);
    }
  });
  const result = await handle.done;
  const text = (type: 'stdout' | 'stderr'): string =>
    events.map((event) => (event.type === type ? event.text : '')).join('');
  return {
    result,
    events,
    stdout: text('stdout'),
    stderr: text('stderr'),
    console: events.flatMap((event) => (event.type === 'console' ? [event.text] : [])).join('\n'),
    files: Object.fromEntries(
      project.snapshot().files.map(({ path, content }) => [path, typeof content === 'string' ? content : [...content]]),
    ),
  };
}

export interface Pause {
  reason: string;
  message?: string;
  /** "function:line", innermost first. */
  stack: string[];
  /** "name = value" for every scope of the innermost frame. */
  scopes: Record<string, string[]>;
  /** What the expressions gave. */
  answers: string[];
}

type Step = 'resume' | 'stepOver' | 'stepInto' | 'stepOut';

/**
 * Runs a program in the debugger. Each pause is described, asked for the given
 * expressions, and left with the next step, or with `resume` when there is none.
 */
async function debug(
  request: SimpleRequest,
  steps: { step: Step; evaluate?: string[] }[] = [],
): Promise<{ pauses: Pause[]; stdout: string; stderr: string; result: RunResult }> {
  const handle = manager.run({ ...request, files: snapshot(request.files) });
  const controller = handle.debug as DebugController;
  const pauses: Pause[] = [];
  const text = { stdout: '', stderr: '' };
  const show = ({ name, value }: DebugVariable): string => `${name} = ${value}`;
  handle.on((event) => {
    if (event.type === 'stdout' || event.type === 'stderr') text[event.type] += event.text;
    if (event.type !== 'paused') return;
    void (async () => {
      const { reason, message, frames } = event.pause;
      const { step, evaluate = [] } = steps[pauses.length] ?? { step: 'resume' };
      const scopes = await controller.scopes(frames[0]!.id);
      const answers: string[] = [];
      for (const expression of evaluate) {
        const answer = await controller.evaluate(expression, frames[0]!.id).catch((error: Error) => error.message);
        const children = typeof answer === 'object' && answer.ref !== undefined ? await controller.children(answer.ref) : [];
        answers.push(typeof answer === 'string' ? answer : `${answer.type} ${answer.value}${children.map((child) => ` | ${show(child)}`).join('')}`);
      }
      pauses.push({
        reason,
        ...(message !== undefined && { message }),
        stack: frames.map(({ name, line }) => `${name}:${line}`),
        scopes: Object.fromEntries(scopes.map(({ name, variables }) => [name, variables.map(show)])),
        answers,
      });
      controller[step]();
    })();
  });
  return { result: await handle.done, pauses, ...text };
}

const harness = { manager, run, debug, snapshot, pip, preview, archive: { readZip, writeZip }, openTerminal: (files: Record<string, FileContent>, options?: Parameters<typeof openTerminal>[2]) => openTerminal(manager, snapshot(files), options) };
export type Harness = typeof harness;

declare global {
  interface Window {
    harness: Harness;
  }
}
window.harness = harness;
