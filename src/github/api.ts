import { problemWith, unreadable } from './errors';
import { type Answer, send, withRetries } from './http';
import { encodePath } from './paths';
import { GitHubError } from './types';

/** Questions to api.github.com. Each one counts towards 60 per hour, so there are few. */

/** The largest list of files GitHub gives out has 100,000 entries, about 30 MB. */
const MAX_ANSWER_BYTES = 64 * 1024 * 1024;

export interface Repo {
  owner: string;
  repo: string;
}

/** Null means that GitHub doesn't know the thing asked for. */
export function ask(path: string, signal?: AbortSignal, format = 'application/vnd.github+json'): Promise<Answer | null> {
  // Waiting for a connection makes sense in the middle of a download, not here.
  if (globalThis.navigator?.onLine === false) {
    return Promise.reject(new GitHubError('network', 'You are offline. Connect to the internet and try again.'));
  }
  return withRetries(async () => {
    const answer = await send(`https://api.github.com/${path}`, { accept: format, maxBytes: MAX_ANSWER_BYTES, signal });
    if (answer.status === 200) return answer;
    if (answer.status === 404 || answer.status === 422) return null;
    throw problemWith(answer);
  }, signal);
}

export function textOf({ bytes }: Answer): string {
  if (!bytes) throw unreadable();
  return new TextDecoder().decode(bytes);
}

export function jsonOf(answer: Answer): unknown {
  try {
    return JSON.parse(textOf(answer));
  } catch {
    throw unreadable();
  }
}

export function repoUrl({ owner, repo }: Repo, rest = ''): string {
  return encodePath(`repos/${owner}/${repo}${rest && `/${rest}`}`);
}
