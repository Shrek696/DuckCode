import { useSyncExternalStore } from 'react';
import { create } from 'zustand';
import type { ProjectMeta, ProjectSettings } from '../vfs/db';
import type { PersistentFs, SaveStatus } from '../vfs/persistent-fs';
import { openProject, recordProjectStats, requestPersistence, updateProject } from '../vfs/projects';
import { toast } from '../ui/toast';
import { confirm } from './dialogs';

/** The project that is open in this tab, and how it opens and closes. */

interface ProjectState {
  status: 'none' | 'opening' | 'open';
  meta: ProjectMeta | null;
  fs: PersistentFs | null;
  /** Goes up whenever a file changes. */
  version: number;
  saving: SaveStatus;
}

const CLOSED: ProjectState = { status: 'none', meta: null, fs: null, version: 0, saving: { state: 'saved' } };

export const useProjectStore = create<ProjectState>(() => CLOSED);

/** For everything inside the workspace, where a project is always open. */
export function currentProject(): { meta: ProjectMeta; fs: PersistentFs } {
  const { meta, fs } = useProjectStore.getState();
  if (!meta || !fs) throw new Error('No project is open.');
  return { meta, fs };
}

export function useProject(): { meta: ProjectMeta; fs: PersistentFs } {
  const meta = useProjectStore((state) => state.meta);
  const fs = useProjectStore((state) => state.fs);
  if (!meta || !fs) throw new Error('No project is open.');
  return { meta, fs };
}

/** Re-renders whenever the project's files change. */
export function useFiles(): PersistentFs {
  useProjectStore((state) => state.version);
  return useProject().fs;
}

type Cleanup = () => void | Promise<void>;
const cleanups = new Set<Cleanup>();

/** Runs when the project closes: editors, terminals and sandboxes end here. */
export function onProjectClose(cleanup: Cleanup): () => void {
  cleanups.add(cleanup);
  return () => cleanups.delete(cleanup);
}

let releaseLock: (() => void) | null = null;
let statsTimer: ReturnType<typeof setTimeout> | undefined;

async function open(id: string): Promise<void> {
  await closeProject();
  useProjectStore.setState({ ...CLOSED, status: 'opening' });
  try {
    if (!(await acquireLock(id))) {
      const answer = await confirm({
        title: 'This project is open in another tab',
        description: 'Changes made in two tabs overwrite each other. Close the other tab first, or continue there.',
        confirm: 'Open it here anyway',
        cancel: 'Go back',
      });
      if (answer !== 'confirm') return leave();
    }
    const { meta, fs } = await openProject(id);
    fs.subscribe(() => {
      useProjectStore.setState(({ version }) => ({ version: version + 1 }));
      clearTimeout(statsTimer);
      statsTimer = setTimeout(() => void refreshStats(fs), 1500);
    });
    fs.onSaveStatus((saving) => {
      const before = useProjectStore.getState().saving;
      useProjectStore.setState({ saving });
      if (saving.state === 'failed' && before.state !== 'failed') {
        toast({ tone: 'error', title: 'Changes could not be stored', detail: saving.problem, duration: 0 });
      }
    });
    useProjectStore.setState({ status: 'open', meta, fs, version: 0, saving: fs.saveStatus });
    // Asks the browser not to clear projects when it runs low on space.
    void requestPersistence();
  } catch (error) {
    toast({
      tone: 'error',
      title: 'The project could not be opened',
      detail: error instanceof Error ? error.message : String(error),
    });
    leave();
  }
}

function leave(): void {
  useProjectStore.setState(CLOSED);
  if (location.hash !== '' && location.hash !== '#/') location.hash = '#/';
}

export async function closeProject(): Promise<void> {
  const { fs } = useProjectStore.getState();
  if (!fs) return;
  for (const cleanup of [...cleanups]) await cleanup();
  cleanups.clear();
  clearTimeout(statsTimer);
  await refreshStats(fs);
  await fs.close();
  releaseLock?.();
  releaseLock = null;
  useProjectStore.setState(CLOSED);
}

async function refreshStats(fs: PersistentFs): Promise<void> {
  const meta = await recordProjectStats(fs).catch(() => null);
  if (meta && useProjectStore.getState().fs === fs) useProjectStore.setState({ meta });
}

export async function changeProject(patch: Partial<Pick<ProjectMeta, 'name' | 'trusted'>>): Promise<void> {
  const { meta } = currentProject();
  const next = await updateProject(meta.id, patch);
  if (useProjectStore.getState().meta?.id === meta.id) useProjectStore.setState({ meta: next });
}

export async function changeProjectSettings(patch: Partial<ProjectSettings>): Promise<void> {
  const { meta } = currentProject();
  const next = await updateProject(meta.id, { settings: { ...meta.settings, ...patch } });
  if (useProjectStore.getState().meta?.id === meta.id) useProjectStore.setState({ meta: next });
}

/** One tab at a time. True when no other tab has the project open. */
function acquireLock(id: string): Promise<boolean> {
  if (!navigator.locks) return Promise.resolve(true);
  return new Promise((resolve) => {
    void navigator.locks.request(`duckcode-project-${id}`, { ifAvailable: true }, (lock) => {
      resolve(lock !== null);
      if (!lock) return undefined;
      return new Promise<void>((release) => {
        releaseLock = release;
      });
    });
  });
}

/* ------------------------------------------------------------ Routing ----- */

/** The address is "#/project/<id>", so reloading and bookmarks work. */
export function goToProject(id: string): void {
  location.hash = `#/project/${id}`;
}

export function goHome(): void {
  location.hash = '#/';
}

function route(): void {
  const id = /^#\/project\/([\w-]+)$/.exec(location.hash)?.[1];
  const { meta, status } = useProjectStore.getState();
  if (id) {
    if (meta?.id !== id) void open(id);
  } else if (status === 'open') {
    void closeProject();
  }
}

export function startRouting(): void {
  window.addEventListener('hashchange', route);
  route();
}

const subscribeToHash = (listener: () => void): (() => void) => {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
};

export function useHash(): string {
  return useSyncExternalStore(subscribeToHash, () => location.hash);
}
