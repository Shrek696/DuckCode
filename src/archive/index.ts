import type { FileSnapshot } from '../shared/types';
import { checkArchiveSize } from './limits';
import { ARCHIVE_LIMITS, ArchiveError, type ArchiveImport, type ArchiveLimits } from './types';
import type { ZipReply, ZipRequest } from './zip.worker';

/** Reads a ZIP file without trusting anything in it. Rejects with an ArchiveError. */
export async function readZip(bytes: Uint8Array, limits: Partial<ArchiveLimits> = {}): Promise<ArchiveImport> {
  // Before the copy for the worker is made.
  checkArchiveSize(bytes, { ...ARCHIVE_LIMITS, ...limits });
  return work<ArchiveImport>({ type: 'read', bytes, limits });
}

/** Packs files and folders, empty ones included, into `rootFolder` if there is one. */
export function writeZip(snapshot: FileSnapshot, rootFolder?: string): Promise<Uint8Array> {
  return work<Uint8Array>({ type: 'write', snapshot, rootFolder });
}

function work<Result>(request: ZipRequest): Promise<Result> {
  const worker = new Worker(new URL('./zip.worker.ts', import.meta.url), { type: 'module', name: 'zip' });
  return new Promise<Result>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<ZipReply>) => {
      if (data.ok) resolve(data.value as Result);
      else reject(data.code ? new ArchiveError(data.code, data.message) : new Error(data.message));
    };
    worker.onerror = (event) => {
      event.preventDefault();
      reject(new Error(event.message || 'The helper for ZIP files could not start. Reload the page and try again.'));
    };
    worker.postMessage(request);
  }).finally(() => worker.terminate());
}
