import type { MenuItem } from '../ui/Menu';
import { toast } from '../ui/toast';
import type { ProjectMeta } from '../vfs/db';
import { deleteProject, duplicateProject, restoreProject, updateProject } from '../vfs/projects';
import { exportStored } from './create';
import { ask, confirm } from './dialogs';
import { changeProject, goHome, goToProject, useProjectStore } from './project';

/** Actions on whole projects, from the start page and from the side bar. */

const listeners = new Set<() => void>();

export function onProjectsChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function projectsChanged(): void {
  for (const listener of listeners) listener();
}

export function projectActions(project: ProjectMeta): MenuItem[] {
  const isOpen = useProjectStore.getState().meta?.id === project.id;
  return [
    { label: 'Open', icon: 'folder-open', disabled: isOpen, onSelect: () => goToProject(project.id) },
    { label: 'Rename', icon: 'pencil', onSelect: () => void renameProject(project) },
    { label: 'Duplicate', icon: 'copy', onSelect: () => void copyProject(project) },
    { label: 'Export as ZIP', icon: 'archive', onSelect: () => void exportStored(project) },
    'separator',
    { label: 'Delete', icon: 'trash', danger: true, onSelect: () => void removeProject(project) },
  ];
}

export async function renameProject(project: ProjectMeta): Promise<void> {
  const name = await ask({
    title: 'Rename the project',
    label: 'Name',
    initial: project.name,
    action: 'Rename',
    validate: (value) => (value.length > 80 ? 'Use at most 80 characters.' : null),
  });
  if (!name || name === project.name) return;
  if (useProjectStore.getState().meta?.id === project.id) await changeProject({ name });
  else await updateProject(project.id, { name });
  projectsChanged();
}

async function copyProject(project: ProjectMeta): Promise<void> {
  const copy = await duplicateProject(project.id);
  projectsChanged();
  toast({ tone: 'success', title: `Made ${copy.name}`, action: { label: 'Open it', run: () => goToProject(copy.id) } });
}

export async function removeProject(project: ProjectMeta): Promise<void> {
  const answer = await confirm({
    title: `Delete ${project.name}?`,
    description: 'The project moves to the bin. You can bring it back for 30 days, then it is erased.',
    confirm: 'Delete project',
    danger: true,
  });
  if (answer !== 'confirm') return;
  if (useProjectStore.getState().meta?.id === project.id) {
    goHome();
    // Closing writes the last changes, which has to be over before the deletion.
    await new Promise<void>((resolve) => {
      const stop = useProjectStore.subscribe((state) => {
        if (state.status !== 'none') return;
        stop();
        resolve();
      });
    });
  }
  await deleteProject(project.id);
  projectsChanged();
  toast({
    title: `Deleted ${project.name}`,
    action: { label: 'Undo', run: () => void restoreProject(project.id).then(projectsChanged) },
  });
}
