import type { Repo } from './api';
import { fetchFile } from './download';
import { inParallel } from './http';
import type { TreeEntry } from './shapes';
import type { ImportPlan } from './types';

/**
 * Finds the files that Git LFS keeps outside the repository. What Git has of
 * them is a pointer, a note of three lines, and an image made of three lines of
 * text would only confuse people.
 *
 * The list of files doesn't tell pointers apart, so they have to be read. That
 * stays cheap: only repositories that set up Git LFS have any, a pointer always
 * has nearly the same size, and these downloads don't count towards the limit
 * on questions.
 */

const POINTER = /^version https:\/\/git-lfs\.github\.com\/spec\/v1\n(?:.+\n)*?oid sha256:[\da-f]{64}\n/;
/** 125 characters and the digits of the real size. */
const MIN_POINTER_BYTES = 126;
const MAX_POINTER_BYTES = 141;
const MAX_SETTINGS_BYTES = 1024 * 1024;

type PlannedFile = ImportPlan['files'][number];

export function isLfsSettings(entry: TreeEntry): boolean {
  return entry.type === 'blob' && !entry.isLink && /(?:^|\/)\.gitattributes$/.test(entry.path) && entry.size <= MAX_SETTINGS_BYTES;
}

export async function findPointers(
  source: Repo & { commit: string },
  settings: PlannedFile[],
  files: PlannedFile[],
  signal?: AbortSignal,
): Promise<Set<PlannedFile>> {
  const found = new Set<PlannedFile>();
  const suspects = files.filter(({ size }) => size >= MIN_POINTER_BYTES && size <= MAX_POINTER_BYTES);
  if (suspects.length === 0) return found;

  const decoder = new TextDecoder();
  let used = false;
  await inParallel(
    settings,
    async (file, _, either) => {
      if (!used) used = /\bfilter=lfs\b/.test(decoder.decode(await fetchFile(source, file, either)));
    },
    signal,
  );
  if (!used) return found;
  await inParallel(
    suspects,
    async (file, _, either) => {
      if (POINTER.test(decoder.decode(await fetchFile(source, file, either)))) found.add(file);
    },
    signal,
  );
  return found;
}
