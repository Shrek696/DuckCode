/** Input for a program, readable by line or by chunk. */
export class StdinQueue {
  #buffer = '';
  #ended = false;
  #wake: (() => void) | null = null;
  readonly #ask: () => void;

  /** `ask` is called whenever a reader has to wait for the user. */
  constructor(ask: () => void) {
    this.#ask = ask;
  }

  get ended(): boolean {
    return this.#ended && this.#buffer === '';
  }

  push(text: string): void {
    if (this.#ended) return;
    this.#buffer += text;
    this.#notify();
  }

  end(): void {
    this.#ended = true;
    this.#notify();
  }

  /** The next line including its line break, or null at the end of input. */
  async readLine(): Promise<string | null> {
    for (;;) {
      const line = this.takeLine();
      if (line !== undefined) return line;
      await this.#more();
    }
  }

  /** Like `readLine`, but returns undefined instead of waiting. */
  takeLine(): string | null | undefined {
    const end = this.#buffer.indexOf('\n');
    if (end >= 0) return this.#take(end + 1);
    if (!this.#ended) return undefined;
    return this.#buffer === '' ? null : this.#take(this.#buffer.length);
  }

  #take(length: number): string {
    const text = this.#buffer.slice(0, length);
    this.#buffer = this.#buffer.slice(length);
    return text;
  }

  #more(): Promise<void> {
    this.#ask();
    return new Promise((resolve) => {
      this.#wake = resolve;
    });
  }

  #notify(): void {
    const wake = this.#wake;
    this.#wake = null;
    wake?.();
  }
}
