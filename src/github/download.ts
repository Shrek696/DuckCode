import { PathTree } from '../archive/path-tree';
import type { FileEntry } from '../shared/types';
import type { Repo } from './api';
import { isTransient, outOfOrder, retryTime, unreadable } from './errors';
import { inParallel, send, throwIfStopped, Transient, withRetries } from './http';
import { encodePath, projectPath } from './paths';
import { type DownloadImport, GitHubError, type ImportPlan } from './types';

const REPORT_EVERY_MS = 50;
/** Longer waits are better left to the person in front of the screen. */
const MAX_WAIT_MS = 10_000;

/**
 * Fetches the files of a plan as they were at its commit. All of them arrive,
 * or the import fails: a project with holes in it is worse than none.
 */
export const downloadImport: DownloadImport = async (plan, onProgress, signal) => {
  throwIfStopped(signal);
  const tree = new PathTree();
  const paths = plan.files.map((file) => place(file.path, plan.folder, tree));
  const progress = { filesDone: 0, filesTotal: plan.files.length, bytesDone: 0, bytesTotal: plan.totalBytes };
  let reported = -Infinity;
  const report = (always = false): void => {
    const now = Date.now();
    if (!always && now - reported < REPORT_EVERY_MS) return;
    reported = now;
    onProgress({ ...progress });
  };

  report(true);
  const files = new Array<FileEntry>(plan.files.length);
  await inParallel(
    plan.files,
    async (file, index, either) => {
      const content = await fetchFile({ ...plan.info, commit: plan.commit }, file, either, (count) => {
        progress.bytesDone += count;
        report();
      });
      files[index] = { path: paths[index]!, content };
      progress.filesDone++;
      report();
    },
    signal,
  );
  report(true);
  throwIfStopped(signal);
  return { files, dirs: tree.dirs() };
};

/** The plan has checked this already. Paths from outside are still checked where they are used. */
function place(path: string, folder: string | null, tree: PathTree): string {
  const target = projectPath(path, folder);
  if (!target.ok || tree.addFile(target.path) !== null) throw unreadable();
  return target.path;
}

/**
 * One file, exactly as large as the list of files says. Negative counts in
 * `onBytes` take back what a failed attempt had reported.
 */
export function fetchFile(
  { owner, repo, commit }: Repo & { commit: string },
  { path, size }: ImportPlan['files'][number],
  signal?: AbortSignal,
  onBytes?: (count: number) => void,
): Promise<Uint8Array> {
  // Many projects are full of empty files, such as __init__.py.
  if (size === 0) return Promise.resolve(new Uint8Array());
  const url = `https://raw.githubusercontent.com/${encodePath(`${owner}/${repo}/${commit}/${path}`)}`;
  return withRetries(async () => {
    let received = 0;
    try {
      const { status, headers, bytes } = await send(url, {
        maxBytes: size,
        signal,
        onBytes: (count) => {
          received += count;
          onBytes?.(count);
        },
      });
      if (status !== 200) throw problemWithFile(status, headers, path);
      if (bytes?.length === size) return bytes;
      throw new Transient(new GitHubError('unexpected', `“${path}” didn’t arrive in one piece. Try the import again.`));
    } catch (error) {
      if (received > 0) onBytes?.(-received);
      throw error;
    }
  }, signal);
}

function problemWithFile(status: number, headers: Headers, path: string): GitHubError | Transient {
  if (status === 429) {
    const retryAt = retryTime(headers);
    const limited = new GitHubError('rate-limited', 'GitHub is slowing down downloads from your network.', retryAt);
    if (!headers.has('retry-after')) return new Transient(limited);
    const wait = retryAt.getTime() - Date.now();
    return wait <= MAX_WAIT_MS ? new Transient(limited, wait) : limited;
  }
  if (isTransient(status)) return new Transient(outOfOrder(status));
  if (status === 404) {
    return new GitHubError('not-found', `“${path}” is no longer on GitHub. Look the repository up again.`);
  }
  return new GitHubError('unexpected', `GitHub refused to send “${path}” (error ${status}). Try again in a few minutes.`);
}
