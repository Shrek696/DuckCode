/**
 * One slow task that several callers wait for, such as downloading an engine.
 *
 * The task runs with the signal of the caller that started it. When that one
 * gives up, the others start it again instead of failing with it.
 */
export class SharedTask<T> {
  #running: Promise<T> | null = null;

  async join(start: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    this.#running ??= start().finally(() => {
      this.#running = null;
    });
    try {
      return await this.#running;
    } catch (error) {
      const abandoned = error instanceof DOMException && error.name === 'AbortError';
      if (abandoned && !signal?.aborted) return this.join(start, signal);
      throw error;
    }
  }
}
