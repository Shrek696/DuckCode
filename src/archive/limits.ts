import { ArchiveError, type ArchiveLimits } from './types';

export function checkArchiveSize(bytes: Uint8Array, limits: ArchiveLimits): void {
  if (bytes.byteLength <= limits.maxArchiveBytes) return;
  throw new ArchiveError('too-large', `This ZIP file is too large. DuckCode opens ZIP files of up to ${inMegabytes(limits.maxArchiveBytes)}.`);
}

export function inMegabytes(bytes: number): string {
  const megabytes = bytes / (1024 * 1024);
  return megabytes >= 1 ? `${Math.floor(megabytes)} MB` : `${Math.ceil(bytes / 1024)} kB`;
}
