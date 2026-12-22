import type { FileSnapshot } from '../shared/types';

export interface ArchiveLimits {
  /** Size of the archive itself. */
  maxArchiveBytes: number;
  maxEntries: number;
  /** Enforced while inflating, never taken from the archive's own headers. */
  maxTotalBytes: number;
  maxFileBytes: number;
}

export const ARCHIVE_LIMITS: ArchiveLimits = {
  maxArchiveBytes: 100 * 1024 * 1024,
  maxEntries: 10_000,
  maxTotalBytes: 256 * 1024 * 1024,
  maxFileBytes: 64 * 1024 * 1024,
};

export interface SkippedEntry {
  /** The name as written in the archive. Untrusted: render as text only. */
  name: string;
  reason: string;
}

export interface ArchiveImport {
  snapshot: FileSnapshot;
  /** A single top-level folder shared by every entry is removed and kept here. */
  rootFolder: string | null;
  skipped: SkippedEntry[];
}

export type ArchiveErrorCode = 'not-a-zip' | 'corrupt' | 'encrypted' | 'too-large' | 'too-many-files' | 'empty';

export class ArchiveError extends Error {
  readonly code: ArchiveErrorCode;

  constructor(code: ArchiveErrorCode, message: string) {
    super(message);
    this.name = 'ArchiveError';
    this.code = code;
  }
}

/* `src/archive/index.ts` exports:
 *   readZip(bytes: Uint8Array, limits?: Partial<ArchiveLimits>): Promise<ArchiveImport>
 *   writeZip(snapshot: FileSnapshot, rootFolder?: string): Promise<Uint8Array>
 * Both run in a worker.
 */
