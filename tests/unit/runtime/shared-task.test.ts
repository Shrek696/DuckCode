import { describe, expect, it } from 'vitest';
import { SharedTask } from '../../../src/runtime/shared-task';

/** Settles when told to, or fails when its signal is aborted. */
function slow(signal: AbortSignal) {
  let finish!: (value: string) => void;
  const promise = new Promise<string>((resolve, reject) => {
    finish = resolve;
    signal.addEventListener('abort', () => reject(signal.reason as Error));
  });
  return { promise, finish };
}

describe('SharedTask', () => {
  it('runs once for everyone who waits', async () => {
    const task = new SharedTask<string>();
    let starts = 0;
    const work = slow(new AbortController().signal);
    const start = () => (starts++, work.promise);
    const both = Promise.all([task.join(start), task.join(start)]);
    work.finish('done');
    expect(await both).toEqual(['done', 'done']);
    expect(starts).toBe(1);
  });

  it('starts again when the first caller gives up', async () => {
    const task = new SharedTask<string>();
    const first = new AbortController();
    const second = new AbortController();
    const work = slow(second.signal);
    const abandoned = task.join(() => slow(first.signal).promise, first.signal);
    const patient = task.join(() => work.promise, second.signal);
    first.abort();
    await expect(abandoned).rejects.toThrow('aborted');
    work.finish('done after all');
    expect(await patient).toBe('done after all');
  });

  it('passes real failures on and can be tried again', async () => {
    const task = new SharedTask<string>();
    await expect(task.join(() => Promise.reject(new Error('offline')))).rejects.toThrow('offline');
    expect(await task.join(() => Promise.resolve('second try'))).toBe('second try');
  });
});
