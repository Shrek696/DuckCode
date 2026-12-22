import type { ArchiveImport, ArchiveLimits } from '../archive/types';
import type { ImportPlan, ImportProgress, RepoInfo, RepoRef } from '../github/types';
import type { PreviewSession } from '../preview/types';
import type { FileSnapshot } from '../shared/types';
import type { TerminalAppearance, TerminalHost, TerminalSession } from '../terminal/types';

/** Parts of the app that load when they are first needed. */

interface TerminalModule {
  createTerminal(host: TerminalHost, appearance: TerminalAppearance): TerminalSession;
}
interface PreviewModule {
  createPreviewSession(): PreviewSession;
}
interface ArchiveModule {
  readZip(bytes: Uint8Array, limits?: Partial<ArchiveLimits>): Promise<ArchiveImport>;
  writeZip(snapshot: FileSnapshot, rootFolder?: string): Promise<Uint8Array>;
}
interface GitHubModule {
  parseRepoUrl(input: string): RepoRef | null;
  getRepo(ref: RepoRef, signal?: AbortSignal): Promise<RepoInfo>;
  listBranches(ref: RepoRef, signal?: AbortSignal): Promise<string[]>;
  planImport(ref: RepoRef, branch: string, signal?: AbortSignal): Promise<ImportPlan>;
  downloadImport(
    plan: ImportPlan,
    onProgress: (progress: ImportProgress) => void,
    signal?: AbortSignal,
  ): Promise<FileSnapshot>;
}

const modules = import.meta.glob(['../terminal/index.ts', '../preview/index.ts', '../archive/index.ts', '../github/index.ts']);

function load<T>(name: string): Promise<T> {
  const loader = modules[`../${name}/index.ts`];
  return loader ? (loader() as Promise<T>) : Promise.reject(new Error(`The ${name} module is missing.`));
}

export const loadTerminal = (): Promise<TerminalModule> => load('terminal');
export const loadPreview = (): Promise<PreviewModule> => load('preview');
export const loadArchive = (): Promise<ArchiveModule> => load('archive');
export const loadGitHub = (): Promise<GitHubModule> => load('github');
