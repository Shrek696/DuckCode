import { createRuntimeManager } from '../../src/runtime';
import * as pip from '../../src/runtime/pip';
import type { RunEvent, RunRequest, RunResult } from '../../src/runtime/types';
import type { FileContent, FileSnapshot } from '../../src/shared/types';
import { MemoryFs } from '../../src/vfs/memory-fs';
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

const harness = { manager, run, snapshot, pip, preview };
export type Harness = typeof harness;

declare global {
  interface Window {
    harness: Harness;
  }
}
window.harness = harness;
