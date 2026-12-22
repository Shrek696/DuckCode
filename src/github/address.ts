import { exactPath } from './paths';
import type { RepoRef } from './types';

/**
 * Reads the addresses people paste. The text is matched as it is, not handed
 * to `URL` first: that would quietly turn look-alike letters, backslashes and
 * line breaks into something that passes.
 */

const WEB = /^(?:https?:\/\/)?(?:www\.)?github\.com\/(.*)$/i;
const SSH = /^git@github\.com:(.*)$/i;
const MAX_LENGTH = 8192;

export function parseRepoUrl(input: string): RepoRef | null {
  const text = input.trim();
  if (text.length > MAX_LENGTH) return null;
  const web = WEB.exec(text);
  const address = (web ?? SSH.exec(text))?.[1] ?? text;
  // The query and the fragment only change what GitHub's page shows.
  const [path] = address.split(/[?#]/, 1);
  const [owner = '', name = '', view, ...rest] = path!.replace(/\/+$/, '').split('/');
  const repo = name.replace(/\.git$/, '');
  if (!isOwner(owner) || !isRepoName(repo)) return null;
  if (view === undefined) return { owner, repo };

  // The short forms name a whole repository, and nothing inside it.
  if (!web || (view !== 'tree' && view !== 'blob')) return null;
  const parts = decodeParts(rest);
  if (!parts) return null;
  // A link to a file stands for the folder the file is in.
  if (view === 'blob' && (parts.length < 2 || parts.pop() === '')) return null;

  // Only a guess when the branch has a slash in its name: see listBranches.
  const [ref, ...inside] = parts;
  if (ref === undefined || !isRefName(ref)) return null;
  if (inside.length === 0) return { owner, repo, ref };
  const folder = inside.join('/');
  return exactPath(folder).ok ? { owner, repo, ref, folder } : null;
}

function decodeParts(parts: string[]): string[] | null {
  try {
    return parts.map(decodeURIComponent);
  } catch {
    return null;
  }
}

/** Accounts from the early days may end in a hyphen or have two in a row. */
export function isOwner(name: string): boolean {
  return /^[a-z\d][a-z\d-]{0,38}$/i.test(name);
}

export function isRepoName(name: string): boolean {
  return /^[\w.-]{1,100}$/.test(name) && !/^\.{1,2}$|\.git$/i.test(name);
}

/** The rules of `git check-ref-format`, for branches and tags. */
export function isRefName(name: string): boolean {
  return (
    name.length > 0 &&
    name.length <= 255 &&
    !/[\u0000-\u0020\u007f~^:?*[\\\ufffd]|\p{Surrogate}/u.test(name) &&
    !/\.\.|@\{|\/\/|^\/|\/$|\.$|^@$|(?:^|\/)\.|\.lock(?:\/|$)/.test(name)
  );
}

export function isCommit(name: string): boolean {
  return /^(?:[\da-f]{40}|[\da-f]{64})$/.test(name);
}

/** What follows the branch in "feature/x/src", or null when the text doesn't start with that branch. */
export function folderAfter(branch: string, text: string): string | null {
  if (text === branch) return '';
  return text.startsWith(`${branch}/`) ? text.slice(branch.length + 1) : null;
}
