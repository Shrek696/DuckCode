import type { FileSnapshot } from '../shared/types';

export interface RepoRef {
  owner: string;
  repo: string;
  /** From a /tree/<branch> URL. Confirmed against the API before use. */
  ref?: string;
  /** Only import this folder, from a /tree/<branch>/<folder> URL. */
  folder?: string;
}

export interface RepoInfo {
  owner: string;
  repo: string;
  description: string | null;
  defaultBranch: string;
  stars: number;
  license: string | null;
  sizeKb: number;
  archived: boolean;
}

export interface ImportPlan {
  info: RepoInfo;
  ref: string;
  commit: string;
  folder: string | null;
  files: { path: string; sha: string; size: number }[];
  totalBytes: number;
  skipped: { path: string; reason: string }[];
}

export type GitHubErrorCode =
  | 'invalid-url'
  | 'not-found'
  | 'rate-limited'
  | 'too-large'
  | 'empty'
  | 'network'
  | 'aborted'
  | 'unexpected';

export class GitHubError extends Error {
  readonly code: GitHubErrorCode;
  /** When a rate limit ends. */
  readonly retryAt?: Date;

  constructor(code: GitHubErrorCode, message: string, retryAt?: Date) {
    super(message);
    this.name = 'GitHubError';
    this.code = code;
    this.retryAt = retryAt;
  }
}

export interface ImportProgress {
  filesDone: number;
  filesTotal: number;
  bytesDone: number;
  bytesTotal: number;
}

/* `src/github/index.ts` exports:
 *   parseRepoUrl(input: string): RepoRef | null            (pure, synchronous)
 *   getRepo(ref: RepoRef, signal?): Promise<RepoInfo>
 *   listBranches(ref: RepoRef, signal?): Promise<string[]>
 *   planImport(ref: RepoRef, branch: string, signal?): Promise<ImportPlan>
 *   downloadImport(plan: ImportPlan, onProgress, signal?): Promise<FileSnapshot>
 * They throw GitHubError. Requests go to api.github.com and
 * raw.githubusercontent.com only, without credentials.
 */
export type DownloadImport = (
  plan: ImportPlan,
  onProgress: (progress: ImportProgress) => void,
  signal?: AbortSignal,
) => Promise<FileSnapshot>;
