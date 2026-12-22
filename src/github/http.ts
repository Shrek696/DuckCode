import { PARALLEL_REQUESTS } from './limits';
import { GitHubError } from './types';

/** Requests without credentials that can be stopped, and that give up on a dead connection. */

export interface Answer {
  status: number;
  headers: Headers;
  /** Null when more arrived than the caller was ready to take. */
  bytes: Uint8Array | null;
}

export interface RequestOptions {
  accept?: string;
  maxBytes: number;
  signal?: AbortSignal;
  /** Called for each piece of a successful answer. */
  onBytes?: (count: number) => void;
}

/** A failure that may pass. `error` is what to say when it doesn't. */
export class Transient extends Error {
  readonly error: GitHubError;
  readonly waitMs?: number;

  constructor(error: GitHubError, waitMs?: number) {
    super(error.message);
    this.error = error;
    this.waitMs = waitMs;
  }
}

const RETRIES = 3;
const FIRST_WAIT_MS = 500;
/** This long without a single byte, and the connection counts as dead. */
const STALL_MS = 30_000;
const MAX_ERROR_BYTES = 64 * 1024;

export async function send(url: string, { accept, maxBytes, signal, onBytes }: RequestOptions): Promise<Answer> {
  throwIfStopped(signal);
  const { host } = new URL(url);
  const stalled = new AbortController();
  let timer = setTimeout(() => stalled.abort(), STALL_MS);
  const alive = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => stalled.abort(), STALL_MS);
  };
  try {
    const response = await fetch(url, {
      headers: accept ? { Accept: accept } : {},
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: signal ? AbortSignal.any([signal, stalled.signal]) : stalled.signal,
    });
    // A renamed repository redirects within the same host. Nothing else is expected.
    if (response.url && new URL(response.url).host !== host) {
      throw new GitHubError('unexpected', `${host} sent DuckCode to another website, so the import was stopped.`);
    }
    const bytes = await readBody(response, response.ok ? maxBytes : MAX_ERROR_BYTES, (count) => {
      alive();
      if (response.ok) onBytes?.(count);
    });
    throwIfStopped(signal);
    return { status: response.status, headers: response.headers, bytes };
  } catch (error) {
    throwIfStopped(signal);
    if (error instanceof GitHubError) throw error;
    throw new Transient(
      new GitHubError('network', `DuckCode can’t reach ${host}. Check your internet connection, and whether your network blocks this address.`),
    );
  } finally {
    clearTimeout(timer);
  }
}

async function readBody(response: Response, maxBytes: number, onBytes: (count: number) => void): Promise<Uint8Array | null> {
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > maxBytes) {
      void reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
    onBytes(value.length);
  }
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}

/** Tries again after a transient failure, and waits longer each time. */
export async function withRetries<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await task();
    } catch (error) {
      if (!(error instanceof Transient)) throw error;
      if (attempt === RETRIES) throw error.error;
      // A little chance keeps parallel requests from coming back all at once.
      await pause(error.waitMs ?? FIRST_WAIT_MS * 2 ** attempt * (0.75 + Math.random() / 2), signal);
    }
  }
}

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = (): void => {
      clearTimeout(timer);
      reject(stopped());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, ms);
    if (signal?.aborted) stop();
    else signal?.addEventListener('abort', stop, { once: true });
  });
}

/** Works through a list with a few requests at a time. The first failure stops the others. */
export async function inParallel<T>(
  items: readonly T[],
  task: (item: T, index: number, signal: AbortSignal) => Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  const failed = new AbortController();
  const either = signal ? AbortSignal.any([signal, failed.signal]) : failed.signal;
  let next = 0;
  const work = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      await task(items[index]!, index, either);
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(PARALLEL_REQUESTS, items.length) }, work));
  } catch (error) {
    failed.abort();
    throw error;
  }
}

function stopped(): GitHubError {
  return new GitHubError('aborted', 'The import was stopped.');
}

export function throwIfStopped(signal?: AbortSignal): void {
  if (signal?.aborted) throw stopped();
}
