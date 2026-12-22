import { append, canWait, costOf, OutputBudget } from '../output';
import type { ProgramCommand, ProgramMessage, RelayLink } from '../protocol';

/**
 * Sits between a program and the app, in its own worker.
 *
 * A program that keeps its thread busy posts its lines one by one (see
 * workers/outbox.ts). The relay takes them off the hands of the thread that
 * draws the interface: whatever arrives within a frame becomes one message. It
 * also enforces the output limit against programs that go around the outbox.
 */
const FLUSH_MS = 16;
const MAX_BATCH_COST = 256 * 1024;

declare const self: {
  onmessage: ((event: MessageEvent<RelayLink>) => void) | null;
};

self.onmessage = ({ data, ports }) => {
  const [program, app] = ports as [MessagePort, MessagePort];
  link(program, app, data.outputLimit);
};

function link(program: MessagePort, app: MessagePort, outputLimit: number): void {
  const budget = new OutputBudget(outputLimit);
  let batch: ProgramMessage[] = [];
  let batchCost = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastFlush = -Infinity;

  const flush = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    app.postMessage(batch);
    batch = [];
    batchCost = 0;
    lastFlush = performance.now();
  };

  const add = (message: ProgramMessage): void => {
    append(batch, message);
    batchCost += costOf(message);
    if (message.type === 'output-limit') program.close();
    // The first line after a pause leaves at once, it shouldn't wait for a timer.
    if (!canWait(message) || batchCost > MAX_BATCH_COST || performance.now() - lastFlush > FLUSH_MS) flush();
    else timer ??= setTimeout(flush, FLUSH_MS);
  };

  program.onmessage = ({ data }: MessageEvent<ProgramMessage[]>) => {
    if (!Array.isArray(data)) return;
    for (const message of data) {
      // The app checks messages in detail. Here they only have to be objects.
      if (typeof message === 'object' && message !== null) budget.admit(message).forEach(add);
    }
  };
  app.onmessage = ({ data }: MessageEvent<ProgramCommand>) => program.postMessage(data);
}
