import type { ImportPlan } from '../github/types';
import type { FileSnapshot } from '../shared/types';
import { TEMPLATES, templateFiles } from '../templates';
import { toast } from '../ui/toast';
import type { ProjectMeta } from '../vfs/db';
import { basename, extname } from '../vfs/paths';
import {
  createProject,
  listProjects,
  readProjectSnapshot,
  saveWorkspaceState,
  type NewProject,
} from '../vfs/projects';
import { emptyLayout, openTab } from '../workbench/layout-model';
import { fileName, messageOf } from './files';
import { loadArchive } from './modules';
import { pickFiles, readPicked, saveToDisk, type PickedFiles } from './pick-files';
import { goToProject } from './project';

/** All the ways a project comes into being. Each one ends with it open. */

export async function createFromTemplate(templateId: string, name: string): Promise<void> {
  const template = TEMPLATES.find((entry) => entry.id === templateId)!;
  const meta = await createProject({
    name: await freeName(name.trim() || template.name),
    snapshot: await templateFiles(template.id),
    origin: { type: 'template', template: template.id },
    // DuckCode wrote this code itself.
    trusted: true,
  });
  await openAtFirst(meta, template.open, template.page !== undefined);
}

export async function createFromZip(file: File): Promise<void> {
  try {
    const { readZip } = await loadArchive();
    const { snapshot, rootFolder, skipped } = await readZip(new Uint8Array(await file.arrayBuffer()));
    await createImported({
      name: rootFolder ?? file.name.replace(/\.zip$/i, ''),
      snapshot,
      origin: { type: 'zip', file: file.name },
      trusted: false,
    });
    reportSkipped(skipped);
  } catch (error) {
    toast({ tone: 'error', title: `${file.name} could not be opened`, detail: messageOf(error) });
  }
}

export async function pickZip(): Promise<void> {
  const [file] = await pickFiles({ accept: '.zip,application/zip', multiple: false });
  if (file) await createFromZip(file);
}

export async function pickFolder(): Promise<void> {
  const files = await pickFiles({ folder: true });
  if (files.length > 0) await createFromPicked(await readPicked(files));
}

export async function createFromPicked({ snapshot, folder, skipped }: PickedFiles): Promise<void> {
  if (snapshot.files.length === 0) {
    toast({ tone: 'warning', title: 'There is nothing to open', detail: skipped[0]?.reason });
    return;
  }
  // A ZIP file dropped on the page is a project, not a file in one.
  const [only] = snapshot.files;
  if (snapshot.files.length === 1 && extname(only!.path) === '.zip') {
    return createFromZip(new File([only!.content as BlobPart], basename(only!.path)));
  }
  try {
    await createImported({
      name: folder ?? basename(only!.path),
      snapshot,
      origin: { type: 'folder', folder: folder ?? 'files' },
      trusted: false,
    });
    reportSkipped(skipped);
  } catch (error) {
    toast({ tone: 'error', title: 'The files could not be opened', detail: messageOf(error) });
  }
}

export async function createFromGitHub(plan: ImportPlan, snapshot: FileSnapshot): Promise<void> {
  await createImported({
    name: plan.folder ? basename(plan.folder) : plan.info.repo,
    snapshot,
    origin: { type: 'github', repo: `${plan.info.owner}/${plan.info.repo}`, ref: plan.ref, commit: plan.commit },
    trusted: false,
  });
}

async function createImported(project: NewProject): Promise<void> {
  const meta = await createProject({ ...project, name: await freeName(project.name) });
  const paths = project.snapshot.files.filter((file) => typeof file.content === 'string').map((file) => file.path);
  const start =
    ['readme.md', 'index.html', 'main.py', 'main.ts', 'main.js']
      .map((name) => paths.find((path) => path.toLowerCase() === `/${name}`))
      .find((path) => path !== undefined) ?? null;
  await openAtFirst(meta, start ? [start] : [], false);
}

async function openAtFirst(meta: ProjectMeta, files: string[], preview: boolean): Promise<void> {
  if (files.length > 0) {
    let layout = emptyLayout();
    for (const [index, path] of files.entries()) layout = openTab(layout, path, { index });
    layout = openTab(layout, files[0]!);
    const saved = readLastFrame();
    await saveWorkspaceState(meta.id, {
      ...saved,
      layout,
      side: { ...saved.side, open: true, view: 'explorer' },
      panel: { ...saved.panel, open: !preview, view: 'terminal' },
      preview: { ...saved.preview, open: preview },
    });
  }
  goToProject(meta.id);
}

/** Sizes the user chose in another project carry over. */
function readLastFrame(): Record<'side' | 'panel' | 'preview', object> {
  try {
    return { side: {}, panel: {}, preview: {}, ...JSON.parse(localStorage.getItem('duckcode:layout') ?? '{}') };
  } catch {
    return { side: {}, panel: {}, preview: {} };
  }
}

async function freeName(name: string): Promise<string> {
  const taken = new Set((await listProjects()).map((project) => project.name.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  for (let n = 2; ; n++) if (!taken.has(`${name} ${n}`.toLowerCase())) return `${name} ${n}`;
}

function reportSkipped(skipped: { name: string; reason: string }[]): void {
  if (skipped.length === 0) return;
  toast({
    tone: 'warning',
    title: skipped.length === 1 ? `${skipped[0]!.name.slice(0, 80)} was left out` : `${skipped.length} files were left out`,
    detail: skipped[0]!.reason,
    duration: 9000,
  });
}

/** Exports a project that isn't open. */
export async function exportStored(meta: ProjectMeta): Promise<void> {
  try {
    const { writeZip } = await loadArchive();
    const bytes = await writeZip(await readProjectSnapshot(meta.id), fileName(meta.name));
    saveToDisk(`${fileName(meta.name)}.zip`, bytes as BlobPart, 'application/zip');
  } catch (error) {
    toast({ tone: 'error', title: 'The ZIP file could not be made', detail: messageOf(error) });
  }
}
