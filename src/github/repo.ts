import { folderAfter, isCommit, isRefName } from './address';
import { ask, jsonOf, repoUrl } from './api';
import { noRepository } from './errors';
import { BRANCHES_PER_PAGE, MAX_BRANCH_PAGES } from './limits';
import { readBranches, readRefs, readRepo } from './shapes';
import type { RepoInfo, RepoRef } from './types';

/** Saves the other calls a question about a repository that was just looked up. */
const known = new WeakMap<RepoRef, RepoInfo>();

export async function getRepo(ref: RepoRef, signal?: AbortSignal): Promise<RepoInfo> {
  const answer = await ask(repoUrl(ref), signal);
  if (!answer) throw noRepository(ref.owner, ref.repo);
  // GitHub follows renames. From here on, only the present name is used.
  const info = readRepo(jsonOf(answer));
  known.set(ref, info);
  return info;
}

export async function repoInfo(ref: RepoRef, signal?: AbortSignal): Promise<RepoInfo> {
  return known.get(ref) ?? getRepo(ref, signal);
}

/**
 * The names of the branches, the default one first. Very long lists are cut.
 *
 * This is also where a link such as /tree/feature/x/src becomes clear. Nothing
 * in it says where the branch ends, so parseRepoUrl takes the first word for
 * the branch. Here the real branches are known, and `ref` itself is corrected:
 * `ref.ref` becomes "feature/x" and `ref.folder` becomes "src". The interface
 * reads both only after this call, and hands the same object to planImport.
 */
export async function listBranches(ref: RepoRef, signal?: AbortSignal): Promise<string[]> {
  const info = await repoInfo(ref, signal);
  const branches = new Set<string>();
  let more = true;
  for (let page = 1; more && page <= MAX_BRANCH_PAGES; page++) {
    const answer = await ask(`${repoUrl(info, 'branches')}?per_page=${BRANCHES_PER_PAGE}&page=${page}`, signal);
    if (!answer) throw noRepository(info.owner, info.repo);
    for (const name of readBranches(jsonOf(answer))) branches.add(name);
    more = /rel="?next"?/.test(answer.headers.get('link') ?? '');
  }
  await settleRef(ref, info, branches, more, signal);
  if (branches.size === 0) return [];
  branches.delete(info.defaultBranch);
  return [info.defaultBranch, ...branches];
}

/**
 * Git keeps "feature" and "feature/x" from existing side by side, so at most
 * one branch fits. Branches go before tags, as on GitHub.
 */
async function settleRef(ref: RepoRef, info: RepoInfo, listed: Set<string>, more: boolean, signal?: AbortSignal): Promise<void> {
  if (ref.ref === undefined || ref.folder === undefined) return;
  const text = `${ref.ref}/${ref.folder}`;
  const fits = (name: string): boolean => folderAfter(name, text) !== null;
  let name = [...listed].find(fits);
  if (name === undefined && !isCommit(ref.ref)) {
    if (more) name = (await refsLike(info, 'heads', text, signal)).find(fits);
    name ??= (await refsLike(info, 'tags', text, signal)).find(fits);
  }
  // Otherwise it is a tag or a commit without a slash, and the guess was right,
  // or it doesn't exist, and planImport says so.
  if (name === undefined) return;
  ref.ref = name;
  const folder = folderAfter(name, text);
  if (folder) ref.folder = folder;
  else delete ref.folder;
}

/** The guess is one word already, so only names of two words or more are worth a question. */
async function refsLike(info: RepoInfo, kind: 'heads' | 'tags', text: string, signal?: AbortSignal): Promise<string[]> {
  const start = text.split('/').slice(0, 2).join('/');
  if (!isRefName(start)) return [];
  const answer = await ask(repoUrl(info, `git/matching-refs/${kind}/${start}`), signal);
  return answer ? readRefs(jsonOf(answer), kind) : [];
}
