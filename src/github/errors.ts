import { type Answer, Transient } from './http';
import { GitHubError } from './types';

/** Turns answers that are not a success into something a person can act on. */

const MINUTE = 60_000;

export function unreadable(): GitHubError {
  return new GitHubError('unexpected', 'GitHub sent an answer that DuckCode can’t read. Try again in a few minutes.');
}

export function noRepository(owner: string, repo: string): GitHubError {
  return new GitHubError('not-found', `There is no public repository ${owner}/${repo}. Check the spelling. Private repositories can’t be imported.`);
}

export function problemWith({ status, headers, bytes }: Answer): GitHubError | Transient {
  const said = bytes ? messageIn(bytes) : '';
  if (isRateLimit(status, headers, said)) {
    return new GitHubError(
      'rate-limited',
      'GitHub allows only a few lookups per hour without an account, and your network has used them up.',
      retryTime(headers),
    );
  }
  if (status === 409) return empty('This repository is empty. Choose one that has files in it.');
  if (status === 403 || status === 451) {
    return new GitHubError('not-found', 'GitHub has blocked access to this repository, so it can’t be imported.');
  }
  return isTransient(status) ? new Transient(outOfOrder(status)) : outOfOrder(status);
}

export function empty(message: string): GitHubError {
  return new GitHubError('empty', message);
}

export function isTransient(status: number): boolean {
  return status === 408 || status >= 500;
}

export function outOfOrder(status: number): GitHubError {
  return new GitHubError('unexpected', `GitHub can’t answer at the moment (error ${status}). Try again in a few minutes.`);
}

/** Every answer says when the limit resets, so a 403 only counts when nothing remains. */
function isRateLimit(status: number, headers: Headers, said: string): boolean {
  if (status === 429) return true;
  if (status !== 403) return false;
  const remaining = headers.get('x-ratelimit-remaining');
  return (
    headers.has('retry-after') ||
    (headers.has('x-ratelimit-reset') && (remaining === null || Number(remaining) === 0)) ||
    /rate limit/i.test(said)
  );
}

/** When it makes sense to ask again. GitHub's advice without a time is one minute. */
export function retryTime(headers: Headers): Date {
  const now = Date.now();
  const after = headers.get('retry-after');
  if (after !== null) {
    const time = /^\d+$/.test(after) ? now + Number(after) * 1000 : Date.parse(after);
    if (isUsable(time, now)) return new Date(time);
  }
  const reset = Number(headers.get('x-ratelimit-reset')) * 1000;
  return new Date(isUsable(reset, now) ? reset : now + MINUTE);
}

/** A clock that is wrong would otherwise send people away for days. */
function isUsable(time: number, now: number): boolean {
  return time > now && time <= now + 24 * 60 * MINUTE;
}

function messageIn(bytes: Uint8Array): string {
  try {
    const body: unknown = JSON.parse(new TextDecoder().decode(bytes));
    const said = (body as { message?: unknown } | null)?.message;
    return typeof said === 'string' ? said : '';
  } catch {
    return '';
  }
}
