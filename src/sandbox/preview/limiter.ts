/**
 * Keeps a page from flooding the app.
 *
 * The page's own runtime already collects and shortens what it sends. A hostile
 * page can get around that, so the limit that counts is this one, outside of
 * its reach.
 */
const INTERVAL_MS = 50;
/** Messages and characters passed on per interval, and how much may be saved up. */
const MESSAGES = 100;
const MAX_MESSAGES = 2_000;
const CHARS = 400_000;
const MAX_CHARS = 8_000_000;

export class MessageLimiter {
  readonly #pass: (messages: unknown[]) => void;
  #queue: unknown[] = [];
  #messages = MAX_MESSAGES;
  #chars = MAX_CHARS;
  #dropped = 0;
  #filled = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(pass: (messages: unknown[]) => void) {
    this.#pass = pass;
  }

  add(messages: unknown[]): void {
    this.#refill();
    for (const message of messages) {
      const size = sizeOf(message);
      if (this.#messages < 1 || size > this.#chars) {
        this.#dropped++;
        continue;
      }
      this.#messages--;
      this.#chars -= size;
      this.#queue.push(message);
    }
    this.#timer ??= setTimeout(() => this.#flush(), 0);
  }

  reset(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#queue = [];
    this.#dropped = 0;
  }

  #flush(): void {
    this.#timer = undefined;
    const messages = this.#queue;
    this.#queue = [];
    if (this.#dropped > 0) {
      const text = `${this.#dropped} messages were left out, because the page sends more than can be shown.`;
      messages.push({ type: 'console', level: 'warn', text });
      this.#dropped = 0;
    }
    if (messages.length > 0) this.#pass(messages);
  }

  #refill(): void {
    const now = performance.now();
    const intervals = (now - this.#filled) / INTERVAL_MS;
    this.#filled = now;
    this.#messages = Math.min(MAX_MESSAGES, this.#messages + intervals * MESSAGES);
    this.#chars = Math.min(MAX_CHARS, this.#chars + intervals * CHARS);
  }
}

/** Messages are flat, apart from a location. Whatever else is in one won't be used. */
function sizeOf(message: unknown): number {
  let size = 50;
  if (typeof message !== 'object' || message === null) return size;
  for (const value of Object.values(message)) if (typeof value === 'string') size += value.length;
  return size;
}
