import { append, canWait, costOf, OutputBudget } from '../output';
import type { ProgramMessage } from '../protocol';

/** Messages that may leave one by one before batching starts, and how fast that recovers. */
const BURST = 500;
const RECOVERY_PER_MS = 0.5;
const MAX_BATCH_MESSAGES = 256;
const MAX_BATCH_COST = 64 * 1024;
const MAX_WAIT_MS = 10;

/**
 * Sends a program's messages to the relay.
 *
 * A program that keeps its thread busy has no timers, so a line that isn't sent
 * right away might only show up when the program is done. Sending each line by
 * itself is fine for ordinary programs, but a tight loop would fill the queue
 * faster than anyone can empty it, until the browser runs out of memory. So
 * lines go out one by one until there are suspiciously many of them, and in
 * batches from then on.
 */
export class Outbox {
  readonly #post: (batch: ProgramMessage[]) => void;
  readonly #now: () => number;
  readonly #budget: OutputBudget;
  #credit = BURST;
  #creditAt: number;
  #batch: ProgramMessage[] = [];
  #batchCost = 0;
  #batchSince = 0;

  constructor(post: (batch: ProgramMessage[]) => void, outputLimit: number, now = () => performance.now()) {
    this.#post = post;
    this.#now = now;
    this.#budget = new OutputBudget(outputLimit);
    this.#creditAt = now();
  }

  send(message: ProgramMessage): void {
    for (const admitted of this.#budget.admit(message)) this.#queue(admitted);
  }

  flush(): void {
    if (this.#batch.length === 0) return;
    this.#post(this.#batch);
    this.#batch = [];
    this.#batchCost = 0;
  }

  #queue(message: ProgramMessage): void {
    const now = this.#now();
    if (this.#batch.length === 0) this.#batchSince = now;
    append(this.#batch, message);
    this.#batchCost += costOf(message);
    const full = this.#batch.length >= MAX_BATCH_MESSAGES || this.#batchCost >= MAX_BATCH_COST;
    if (!canWait(message) || full || now - this.#batchSince >= MAX_WAIT_MS || this.#hasCredit(now)) this.flush();
  }

  #hasCredit(now: number): boolean {
    this.#credit = Math.min(BURST, this.#credit + (now - this.#creditAt) * RECOVERY_PER_MS);
    this.#creditAt = now;
    if (this.#credit < 1) return false;
    this.#credit--;
    return true;
  }
}
