import type { FileEntry, FileSnapshot } from '../shared/types';
import { sanitizeUntrustedPath } from '../vfs/paths';
import { FS_LIMITS } from '../vfs/types';

/** Reads files and folders the user picks or drops. Their names are untrusted input. */

export interface PickedFiles {
  snapshot: FileSnapshot;
  /** Name of the folder they were in, when they all came from one. */
  folder: string | null;
  skipped: { name: string; reason: string }[];
}

interface Candidate {
  path: string;
  file: Pick<File, 'size' | 'arrayBuffer'>;
}

/** Folders that are generated or huge and never what someone wants to edit. */
const SKIPPED_FOLDERS = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv', '.DS_Store', '.next', 'target']);

export function pickFiles(options: { folder?: boolean; accept?: string; multiple?: boolean } = {}): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = options.multiple ?? true;
    if (options.accept) input.accept = options.accept;
    if (options.folder) input.webkitdirectory = true;
    input.addEventListener('change', () => resolve([...(input.files ?? [])]));
    input.addEventListener('cancel', () => resolve([]));
    input.click();
  });
}

export const canPickFolders = 'webkitdirectory' in HTMLInputElement.prototype;

export function readPicked(files: File[]): Promise<PickedFiles> {
  return read(files.map((file) => ({ path: file.webkitRelativePath || file.name, file })));
}

/** Has to be called while the drop event is being handled: the data is gone afterwards. */
export function readDropped(data: DataTransfer): Promise<PickedFiles> {
  const entries = [...data.items]
    .filter((item) => item.kind === 'file')
    .map((item) => item.webkitGetAsEntry?.() ?? item.getAsFile())
    .filter((entry) => entry !== null);
  return Promise.all(entries.map((entry) => (entry instanceof File ? [{ path: entry.name, file: entry }] : walk(entry))))
    .then((lists) => read(lists.flat()));
}

export function hasFiles(data: DataTransfer | null): boolean {
  return data?.types.includes('Files') ?? false;
}

async function walk(entry: FileSystemEntry): Promise<Candidate[]> {
  if (entry.isFile) {
    const path = entry.fullPath.replace(/^\//, '');
    return new Promise((resolve) => {
      const unreadable = { path, file: { size: 0, arrayBuffer: () => Promise.reject(new Error('unreadable')) } };
      (entry as FileSystemFileEntry).file((file) => resolve([{ path, file }]), () => resolve([unreadable]));
    });
  }
  if (SKIPPED_FOLDERS.has(entry.name)) return [];
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const found: Candidate[] = [];
  // Browsers hand out at most 100 entries per call.
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve) => reader.readEntries(resolve, () => resolve([])));
    if (batch.length === 0) return found;
    for (const child of batch) found.push(...(await walk(child)));
    if (found.length > FS_LIMITS.maxFiles) return found;
  }
}

async function read(candidates: Candidate[]): Promise<PickedFiles> {
  const skipped: PickedFiles['skipped'] = [];
  const files: FileEntry[] = [];
  let total = 0;
  const wanted = candidates.filter(({ path }) => !path.split('/').some((part) => SKIPPED_FOLDERS.has(part)));
  if (wanted.length < candidates.length) {
    skipped.push({ name: `${candidates.length - wanted.length} files`, reason: 'Dependencies and generated folders are left out.' });
  }
  for (const { path, file } of wanted) {
    const safe = sanitizeUntrustedPath(path);
    if (!safe.ok) skipped.push({ name: path, reason: safe.reason });
    else if (file.size > FS_LIMITS.maxFileBytes) skipped.push({ name: path, reason: 'Larger than 64 MB.' });
    else if (files.length >= FS_LIMITS.maxFiles) skipped.push({ name: path, reason: 'More files than a project can hold.' });
    else if ((total += file.size) > FS_LIMITS.maxProjectBytes) skipped.push({ name: path, reason: 'The project would be larger than 512 MB.' });
    else {
      // Locked files, files that are only online and very long paths on Windows.
      const content = await file.arrayBuffer().catch(() => null);
      if (content) files.push({ path: safe.path, content: new Uint8Array(content) });
      else skipped.push({ name: path, reason: 'The browser wasn’t allowed to read it.' });
    }
  }
  const tops = new Set(files.map((file) => file.path.split('/')[1]));
  const inFolder = files.length > 0 && tops.size === 1 && files.every((file) => file.path.split('/').length > 2);
  const folder = inFolder ? [...tops][0]! : null;
  return {
    snapshot: {
      files: folder ? files.map((file) => ({ ...file, path: file.path.slice(folder.length + 1) })) : files,
      dirs: [],
    },
    folder,
    skipped,
  };
}

export function saveToDisk(name: string, content: BlobPart, type = 'application/octet-stream'): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
