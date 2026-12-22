import { isCommit, isOwner, isRefName, isRepoName } from './address';
import { unreadable } from './errors';
import type { RepoInfo } from './types';

/** Checks what GitHub sent before anything else looks at it. */

export interface TreeEntry {
  /** As Git has it. Untrusted. */
  path: string;
  type: 'blob' | 'tree' | 'commit';
  isLink: boolean;
  sha: string;
  /** Zero for everything but files. */
  size: number;
}

export interface Tree {
  entries: TreeEntry[];
  /** GitHub left entries out because there are too many. */
  truncated: boolean;
}

type Fields = Record<string, unknown>;

export function readRepo(value: unknown): RepoInfo {
  const repo = fields(value);
  const owner = fields(repo.owner).login;
  const { name, default_branch: defaultBranch, description, license } = repo;
  if (typeof owner !== 'string' || !isOwner(owner)) throw unreadable();
  if (typeof name !== 'string' || !isRepoName(name)) throw unreadable();
  if (typeof defaultBranch !== 'string' || !isRefName(defaultBranch)) throw unreadable();
  // The rest is only shown. An import doesn't have to fail because of it.
  return {
    owner,
    repo: name,
    defaultBranch,
    description: typeof description === 'string' && description.trim() !== '' ? description.trim().slice(0, 1000) : null,
    stars: count(repo.stargazers_count),
    license: readLicense(license),
    sizeKb: count(repo.size),
    archived: repo.archived === true,
  };
}

function readLicense(value: unknown): string | null {
  if (typeof value !== 'object' || value === null) return null;
  const { spdx_id: id, name } = value as Fields;
  if (typeof id === 'string' && id !== '' && id !== 'NOASSERTION') return id.slice(0, 100);
  return typeof name === 'string' && name !== '' ? name.slice(0, 100) : null;
}

export function readBranches(value: unknown): string[] {
  return names(value, 'name', '');
}

/** Names of branches or tags from entries such as "refs/heads/main". */
export function readRefs(value: unknown, kind: 'heads' | 'tags'): string[] {
  return names(value, 'ref', `refs/${kind}/`);
}

function names(value: unknown, field: string, prefix: string): string[] {
  if (!Array.isArray(value)) throw unreadable();
  return value.flatMap((entry) => {
    const name = fields(entry)[field];
    if (typeof name !== 'string') throw unreadable();
    return name.startsWith(prefix) && isRefName(name.slice(prefix.length)) ? [name.slice(prefix.length)] : [];
  });
}

export function readTree(value: unknown): Tree {
  const { tree, truncated } = fields(value);
  if (!Array.isArray(tree) || typeof truncated !== 'boolean') throw unreadable();
  return { entries: tree.map(readEntry), truncated };
}

function readEntry(value: unknown): TreeEntry {
  const { path, type, mode, sha, size } = fields(value);
  if (typeof path !== 'string' || typeof mode !== 'string' || typeof sha !== 'string' || !isCommit(sha)) throw unreadable();
  if (type !== 'blob' && type !== 'tree' && type !== 'commit') throw unreadable();
  if (type !== 'blob') return { path, type, isLink: false, sha, size: 0 };
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) throw unreadable();
  return { path, type, isLink: mode === '120000', sha, size };
}

function fields(value: unknown): Fields {
  if (typeof value !== 'object' || value === null) throw unreadable();
  return value as Fields;
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}
