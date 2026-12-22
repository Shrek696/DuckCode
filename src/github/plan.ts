import { PathTree, sentence } from '../archive/path-tree';
import { folderAfter, isCommit, isRefName } from './address';
import { ask, jsonOf, repoUrl, textOf } from './api';
import { empty, unreadable } from './errors';
import { throwIfStopped } from './http';
import { findPointers, isLfsSettings } from './lfs';
import { IMPORT_LIMITS } from './limits';
import { encodePath, projectPath } from './paths';
import { repoInfo } from './repo';
import { readTree, type Tree, type TreeEntry } from './shapes';
import { GitHubError, type ImportPlan, type RepoInfo, type RepoRef } from './types';

type PlannedFile = ImportPlan['files'][number];

/**
 * Finds out what an import would bring in, without downloading it. `branch` can
 * also be a tag or a commit.
 *
 * The paths in the plan are those of the repository, folder included, because
 * the download has to ask for them by that name.
 */
export async function planImport(ref: RepoRef, branch: string, signal?: AbortSignal): Promise<ImportPlan> {
  throwIfStopped(signal);
  const info = await repoInfo(ref, signal);
  const commit = await findCommit(info, branch, signal);
  const folder = folderOn(ref, branch);
  const { entries, settings } = await listFiles(info, commit, branch, folder, signal);

  const tree = new PathTree();
  const skipped: ImportPlan['skipped'] = [];
  let files: PlannedFile[] = [];
  for (const entry of entries) {
    if (entry.type === 'tree') continue;
    const reason = kindProblem(entry) ?? placeProblem(entry, folder, tree);
    if (reason === null) files.push(plain(entry));
    else skipped.push({ path: entry.path, reason: sentence(reason) });
  }
  if (files.length === 0 && skipped.length === 0) {
    throw empty(`There are no files on “${branch}”. Choose another branch.`);
  }
  checkTotals(files, info, branch, folder);

  const pointers = await findPointers({ ...info, commit }, settings.map(plain), files, signal);
  if (pointers.size > 0) {
    files = files.filter((file) => !pointers.has(file));
    for (const { path } of pointers) {
      skipped.push({ path, reason: 'Kept in Git LFS, which DuckCode can’t download from.' });
    }
  }
  throwIfStopped(signal);
  return { info, ref: branch, commit, folder, files, totalBytes: sum(files), skipped };
}

/**
 * Usually listBranches has set the folder right. When the caller knows the
 * branch without it, "feature" and "x/src" still have to come out as "src".
 */
function folderOn(ref: RepoRef, branch: string): string | null {
  if (ref.folder === undefined) return null;
  if (ref.ref !== undefined && branch.startsWith(`${ref.ref}/`)) {
    const folder = folderAfter(branch, `${ref.ref}/${ref.folder}`);
    if (folder !== null) return folder || null;
  }
  return ref.folder;
}

async function findCommit(info: RepoInfo, branch: string, signal?: AbortSignal): Promise<string> {
  if (isRefName(branch)) {
    // A tag may have the name of a branch. The branch is what was chosen, so it goes first.
    for (const name of isCommit(branch) ? [branch] : [`heads/${branch}`, branch]) {
      const answer = await ask(repoUrl(info, `commits/${name}`), signal, 'application/vnd.github.sha');
      if (!answer) continue;
      const commit = textOf(answer).trim();
      if (!isCommit(commit)) throw unreadable();
      return commit;
    }
  }
  throw new GitHubError('not-found', `${info.owner}/${info.repo} has no branch “${branch}”. Choose another one, or check the address.`);
}

interface Listing {
  /** Everything in the folder, or in the whole repository. */
  entries: TreeEntry[];
  /** Settings of Git that apply to those files. They may lie further up. */
  settings: TreeEntry[];
}

async function listFiles(info: RepoInfo, commit: string, branch: string, folder: string | null, signal?: AbortSignal): Promise<Listing> {
  const whole = await askTree(info, commit, true, signal);
  if (folder === null) {
    if (whole.truncated) throw tooLarge('This repository holds more files than GitHub lists at once.', info, branch);
    return withSettings(whole.entries);
  }
  const { entries, settings } = whole.truncated ? await walkTo(info, commit, branch, folder, signal) : withSettings(whole.entries);
  const start = `${folder.normalize('NFC')}/`;
  const inside = entries.filter((entry) => entry.path.normalize('NFC').startsWith(start));
  if (inside.length === 0) throw noFolder(folder, branch);
  const applies = ({ path }: TreeEntry): boolean => {
    const place = path.normalize('NFC').slice(0, -'.gitattributes'.length);
    return place.startsWith(start) || start.startsWith(place);
  };
  return { entries: inside, settings: settings.filter(applies) };
}

function withSettings(entries: TreeEntry[]): Listing {
  return { entries, settings: entries.filter(isLfsSettings) };
}

/**
 * GitHub cuts off the list of a very large repository. A folder in it can still
 * be small enough, so this goes down to it one level at a time.
 */
async function walkTo(info: RepoInfo, commit: string, branch: string, folder: string, signal?: AbortSignal): Promise<Listing> {
  const settings: TreeEntry[] = [];
  let sha = commit;
  let above = '';
  const below = ({ entries }: Tree): TreeEntry[] => entries.map((entry) => ({ ...entry, path: above + entry.path }));
  for (const name of folder.normalize('NFC').split('/')) {
    const level = await askTree(info, sha, false, signal);
    settings.push(...below(level).filter(isLfsSettings));
    const next = level.entries.find((entry) => entry.type === 'tree' && entry.path.normalize('NFC') === name);
    if (!next && level.truncated) throw tooLarge('This folder holds more files than GitHub lists at once.', info, branch);
    if (!next) throw noFolder(folder, branch);
    above += `${next.path}/`;
    sha = next.sha;
  }
  const inner = await askTree(info, sha, true, signal);
  if (inner.truncated) throw tooLarge('This folder holds more files than GitHub lists at once.', info, branch);
  const entries = below(inner);
  return { entries, settings: [...settings, ...entries.filter(isLfsSettings)] };
}

async function askTree(info: RepoInfo, sha: string, recursive: boolean, signal?: AbortSignal): Promise<Tree> {
  const answer = await ask(repoUrl(info, `git/trees/${sha}`) + (recursive ? '?recursive=1' : ''), signal);
  if (!answer) throw unreadable();
  return readTree(jsonOf(answer));
}

function kindProblem(entry: TreeEntry): string | null {
  if (entry.type === 'commit') return 'A submodule, which is a link to another repository.';
  if (entry.isLink) return 'A symbolic link, which DuckCode can’t follow.';
  if (entry.size > IMPORT_LIMITS.maxFileBytes) return `Larger than ${megabytes(IMPORT_LIMITS.maxFileBytes)}.`;
  return null;
}

/** Null when the file has a place in the project, and then it is taken. */
function placeProblem(entry: TreeEntry, folder: string | null, tree: PathTree): string | null {
  const target = projectPath(entry.path, folder);
  return target.ok ? tree.addFile(target.path) : target.reason;
}

function checkTotals(files: PlannedFile[], info: RepoInfo, branch: string, folder: string | null): void {
  const { maxFiles, maxTotalBytes } = IMPORT_LIMITS;
  const what = folder === null ? 'This repository' : 'This folder';
  const total = sum(files);
  if (files.length <= maxFiles && total <= maxTotalBytes) return;
  const problem =
    files.length > maxFiles
      ? `${what} has ${files.length.toLocaleString('en')} files, and DuckCode imports up to ${maxFiles.toLocaleString('en')}.`
      : `${what} holds ${megabytes(total)}, and DuckCode imports up to ${megabytes(maxTotalBytes)}.`;
  throw tooLarge(problem, info, branch, partThatFits(files, folder));
}

function tooLarge(problem: string, info: RepoInfo, branch: string, folder?: string | null): GitHubError {
  const address = `github.com/${info.owner}/${info.repo}/tree/${encodePath(branch)}/`;
  const advice = folder
    ? `Paste the address of one folder instead, such as ${address}${encodePath(folder)}.`
    : 'Open the folder you need on GitHub and paste its address instead.';
  return new GitHubError('too-large', `${problem} ${advice}`);
}

/** The folder with the most files among those one level down that can be imported. */
function partThatFits(files: PlannedFile[], folder: string | null): string | null {
  const depth = folder === null ? 0 : folder.split('/').length;
  const parts = new Map<string, PlannedFile[]>();
  for (const file of files) {
    const names = file.path.split('/');
    if (names.length <= depth + 1) continue;
    const part = names.slice(0, depth + 1).join('/');
    const known = parts.get(part);
    if (known) known.push(file);
    else parts.set(part, [file]);
  }
  let best: string | null = null;
  for (const [part, inside] of parts) {
    if (inside.length > IMPORT_LIMITS.maxFiles || sum(inside) > IMPORT_LIMITS.maxTotalBytes) continue;
    if (best === null || inside.length > parts.get(best)!.length) best = part;
  }
  return best;
}

function noFolder(folder: string, branch: string): GitHubError {
  return new GitHubError('not-found', `There is no folder “${folder}” on “${branch}”. Choose another branch, or check the address.`);
}

function plain({ path, sha, size }: TreeEntry): PlannedFile {
  return { path, sha, size };
}

function sum(files: PlannedFile[]): number {
  return files.reduce((total, { size }) => total + size, 0);
}

function megabytes(bytes: number): string {
  return `${Math.ceil(bytes / (1024 * 1024)).toLocaleString('en')} MB`;
}
