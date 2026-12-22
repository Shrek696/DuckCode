import { useSettings } from '../settings/settings';
import type { FileSnapshot } from '../shared/types';
import { toast } from '../ui/toast';
import { basename, dirname, isWithin, joinPath, nameProblem, nextFreeName } from '../vfs/paths';
import { createBackup, listBin, restoreFromBin } from '../vfs/projects';
import { FsError } from '../vfs/types';
import { closeTabsNow, openFile, setExpanded, useWorkspace } from '../workbench/workspace';
import { confirm } from './dialogs';
import { openDocuments, saveAll } from './editor-service';
import { loadArchive } from './modules';
import { pickFiles, readPicked, saveToDisk, type PickedFiles } from './pick-files';
import { currentProject } from './project';

/** What people do with files: careful, reversible and with a word when something is odd. */

/** What is wrong with a name in this folder, or null when it can be used. */
export function checkName(dir: string, name: string, current?: string): string | null {
  // New files may bring their folders along: "src/util/math.ts".
  for (const part of current === undefined ? name.split('/') : [name]) {
    const problem = nameProblem(part);
    if (problem) return `The name ${problem}`;
  }
  if (name !== current && currentProject().fs.exists(joinPath(dir, name))) return `${name} already exists here.`;
  return null;
}

/** Folders in the name are created on the way: "src/util/math.ts". */
export function createFile(dir: string, name: string): string {
  const { fs } = currentProject();
  const path = joinPath(dir, name);
  fs.writeFile(path, '');
  setExpanded(parents(path), true);
  openFile(path);
  return path;
}

export function createFolder(dir: string, name: string): string {
  const path = joinPath(dir, name);
  currentProject().fs.mkdir(path, { recursive: true });
  setExpanded([...parents(path), path], true);
  return path;
}

export function parents(path: string): string[] {
  const found: string[] = [];
  for (let at = dirname(path); at !== '/'; at = dirname(at)) found.push(at);
  return found;
}

export function rename(path: string, name: string): string {
  const target = joinPath(dirname(path), name);
  if (target !== path) {
    saveAll();
    currentProject().fs.move(path, target);
  }
  return target;
}

/** Moves or copies files into a folder and asks before anything is replaced. */
export async function place(paths: string[], dir: string, copy = false): Promise<string[]> {
  const { fs } = currentProject();
  saveAll();
  const sources = outermost(paths).filter((path) => copy || dirname(path) !== dir);
  const impossible = sources.find((path) => isWithin(dir, path) && fs.stat(path)?.kind === 'dir');
  if (impossible) {
    toast({ tone: 'warning', title: `${basename(impossible)} can’t be put into itself` });
    return [];
  }
  const clashes = sources.filter((path) => fs.exists(joinPath(dir, basename(path))));
  let replace = false;
  if (clashes.length > 0 && !(copy && clashes.every((path) => dirname(path) === dir))) {
    const answer = await confirm({
      title: clashes.length === 1 ? `Replace ${basename(clashes[0]!)}?` : `Replace ${clashes.length} files?`,
      description: 'This folder already has files with the same name. Replaced files go to the bin.',
      confirm: 'Replace',
      alternative: 'Keep both',
      danger: true,
    });
    if (!answer) return [];
    replace = answer === 'confirm';
  }
  const moved: string[] = [];
  report(() =>
    fs.batch(() => {
      for (const source of sources) {
        const name = basename(source);
        let target = joinPath(dir, name);
        if (fs.exists(target)) {
          if (replace && target !== source) fs.remove(target, { recursive: true });
          else target = joinPath(dir, nextFreeName(name, (candidate) => fs.exists(joinPath(dir, candidate))));
        }
        if (copy) fs.copy(source, target);
        else fs.move(source, target);
        moved.push(target);
      }
    }),
  );
  if (dir !== '/') setExpanded([dir], true);
  return moved;
}

export async function duplicate(paths: string[]): Promise<string[]> {
  const made: string[] = [];
  for (const path of outermost(paths)) made.push(...(await place([path], dirname(path), true)));
  return made;
}

export async function remove(paths: string[]): Promise<boolean> {
  const { fs } = currentProject();
  const targets = outermost(paths).filter((path) => path !== '/' && fs.exists(path));
  if (targets.length === 0) return false;
  const first = basename(targets[0]!);
  const what = targets.length === 1 ? first : `${targets.length} items`;
  if (useSettings.getState().confirmDelete) {
    const isFolder = targets.length === 1 && fs.stat(targets[0]!)?.kind === 'dir';
    const inside = isFolder ? fs.walk(targets[0]).filter((stat) => stat.kind === 'file').length : 0;
    const answer = await confirm({
      title: `Delete ${what}?`,
      description: `${inside > 0 ? `The folder holds ${inside === 1 ? 'one file' : `${inside} files`}. ` : ''}You can bring it back from the bin for 30 days.`,
      confirm: 'Delete',
      danger: true,
    });
    if (answer !== 'confirm') return false;
  }
  saveAll();
  fs.batch(() => {
    for (const path of targets) fs.remove(path, { recursive: true });
  });
  toast({ title: `Deleted ${what}`, action: { label: 'Undo', run: () => void undoRemove(targets) } });
  return true;
}

async function undoRemove(paths: string[]): Promise<void> {
  const { fs, meta } = currentProject();
  const bin = await listBin(meta.id);
  for (const path of paths) {
    const entry = bin.find((candidate) => candidate.path === path);
    if (entry) await restoreFromBin(fs, entry);
  }
}

/** A selection may hold a folder and things inside it. Only the folder counts. */
export function outermost(paths: string[]): string[] {
  const unique = [...new Set(paths)];
  return unique.filter((path) => !unique.some((other) => other !== path && isWithin(path, other)));
}

/* ---------------------------------------------------- In and out ---------- */

export async function importFiles(dir: string, folder = false): Promise<void> {
  const files = await pickFiles({ folder });
  if (files.length > 0) await addPicked(dir, await readPicked(files));
}

export async function addPicked(dir: string, { snapshot, folder, skipped }: PickedFiles): Promise<void> {
  const { fs } = currentProject();
  const base = folder ? joinPath(dir, folder) : dir;
  const files = snapshot.files.map((file) => ({ ...file, path: joinPath(base, file.path.slice(1)) }));
  if (files.length === 0) {
    if (skipped.length > 0) toast({ tone: 'warning', title: 'Nothing was imported', detail: skipped[0]!.reason });
    return;
  }
  const clashes = files.filter((file) => fs.exists(file.path));
  let keepBoth = false;
  if (clashes.length > 0) {
    const answer = await confirm({
      title: clashes.length === 1 ? `Replace ${basename(clashes[0]!.path)}?` : `Replace ${clashes.length} files?`,
      description: 'These files already exist in the project. A backup is made before they are replaced.',
      confirm: 'Replace',
      alternative: 'Keep both',
      danger: true,
    });
    if (!answer) return;
    keepBoth = answer === 'alternative';
    if (!keepBoth) await createBackup(fs, 'Before importing files', true);
  }
  const done = report(() =>
    fs.batch(() => {
      for (const file of files) {
        const at = dirname(file.path);
        const path = keepBoth && fs.exists(file.path)
          ? joinPath(at, nextFreeName(basename(file.path), (name) => fs.exists(joinPath(at, name))))
          : file.path;
        fs.writeFile(path, file.content, { origin: 'import' });
      }
    }),
  );
  if (!done) return;
  if (base !== '/') setExpanded([base, ...parents(base)], true);
  toast({
    tone: 'success',
    title: files.length === 1 ? `Imported ${basename(files[0]!.path)}` : `Imported ${files.length} files`,
    detail: skipped.length > 0 ? `${skipped.length} left out. ${skipped[0]!.reason}` : undefined,
  });
  if (files.length === 1 && !fs.stat(files[0]!.path)?.binary) openFile(files[0]!.path);
}

export async function download(paths: string[]): Promise<void> {
  const { fs, meta } = currentProject();
  saveAll();
  const [only] = paths;
  if (paths.length === 1 && only && fs.stat(only)?.kind === 'file') {
    return saveToDisk(basename(only), fs.readBytes(only) as BlobPart);
  }
  const wanted = (path: string): boolean => paths.some((root) => isWithin(path, root));
  const all = fs.snapshot();
  const base = paths.length === 1 && only ? dirname(only) : '/';
  const cut = (path: string): string => (base === '/' ? path : path.slice(base.length));
  await saveZip(paths.length === 1 && only ? basename(only) : meta.name, {
    files: all.files.filter((file) => wanted(file.path)).map((file) => ({ ...file, path: cut(file.path) })),
    dirs: all.dirs.filter(wanted).map(cut),
  });
}

export async function exportProject(): Promise<void> {
  const { fs, meta } = currentProject();
  saveAll();
  await saveZip(meta.name, fs.snapshot(), fileName(meta.name));
}

async function saveZip(name: string, snapshot: FileSnapshot, rootFolder?: string): Promise<void> {
  try {
    const { writeZip } = await loadArchive();
    const bytes = await writeZip(snapshot, rootFolder);
    saveToDisk(`${fileName(name)}.zip`, bytes as BlobPart, 'application/zip');
    toast({ tone: 'success', title: `Exported ${fileName(name)}.zip` });
  } catch (error) {
    toast({ tone: 'error', title: 'The ZIP file could not be made', detail: messageOf(error) });
  }
}

/** A project name that every operating system accepts as a file name. */
export function fileName(name: string): string {
  return name.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'project';
}

/* ------------------------------------------------------------- Closing ---- */

/** Closes tabs and asks about edits that exist nowhere else. */
export async function closeFiles(group: string, paths: string[]): Promise<void> {
  const documents = openDocuments();
  const { layout } = useWorkspace.getState();
  const elsewhere = new Set(layout.groups.filter((entry) => entry.id !== group).flatMap((entry) => entry.tabs.map((tab) => tab.path)));
  const unsaved = paths.filter((path) => documents?.isDirty(path) && !elsewhere.has(path));
  if (unsaved.length > 0 && !useSettings.getState().autoSave) {
    const answer = await confirm({
      title: unsaved.length === 1 ? `Save changes to ${basename(unsaved[0]!)}?` : `Save changes to ${unsaved.length} files?`,
      description: 'Your edits are lost if you don’t save them.',
      confirm: 'Save',
      alternative: 'Don’t save',
    });
    if (!answer) return;
    for (const path of unsaved) {
      if (answer === 'confirm') documents?.save(path);
      else documents?.revert(path);
    }
  } else {
    for (const path of unsaved) documents?.save(path);
  }
  closeTabsNow(group, paths);
  for (const path of paths) if (!elsewhere.has(path)) documents?.release(path);
}

/** Runs a change and says in plain words why it failed. */
export function report(change: () => void): boolean {
  try {
    change();
    return true;
  } catch (error) {
    toast({ tone: 'error', title: error instanceof FsError ? 'That didn’t work' : 'Something went wrong', detail: messageOf(error) });
    return false;
  }
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
