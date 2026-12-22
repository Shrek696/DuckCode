import { FS_LIMITS } from '../vfs/types';

/** What one import may bring in. More would make a browser tab slow. */
export const IMPORT_LIMITS = {
  maxFiles: 5000,
  maxTotalBytes: 100 * 1024 * 1024,
  /** Larger files are left out, the rest is imported. */
  maxFileBytes: FS_LIMITS.maxFileBytes,
} as const;

/** Without an account GitHub answers 60 questions per hour, and each page of branches is one. */
export const MAX_BRANCH_PAGES = 3;
export const BRANCHES_PER_PAGE = 100;

export const PARALLEL_REQUESTS = 8;
