/**
 * Opens dialogs by name. Each one is loaded when it is first needed, which
 * keeps the start page small.
 */

export const openNewProject = (template?: string): Promise<void> =>
  import('./NewProjectDialog').then((module) => module.open(template));

export const openGitHubImport = (address?: string): Promise<void> =>
  import('./GitHubDialog').then((module) => module.open(address));

export const openSettings = (section?: string): Promise<void> =>
  import('../settings/SettingsDialog').then((module) => module.open(section));

export const openShortcuts = (): Promise<void> => import('./ShortcutsDialog').then((module) => module.open());

export const openPrivacy = (): Promise<void> => import('./PrivacyDialog').then((module) => module.open());

export const openProjectSettings = (): Promise<void> =>
  import('./ProjectSettingsDialog').then((module) => module.open());

export const openRecovery = (): Promise<void> => import('./RecoveryDialog').then((module) => module.open());

let palette: typeof import('./Palette') | null = null;

export async function preparePalette(): Promise<void> {
  palette ??= await import('./Palette');
}

/**
 * "" for files, ">" for commands, ":" for a line. People type right after the
 * shortcut, so once the palette has loaded it opens within the same key press.
 */
export async function openPalette(prefix: string): Promise<void> {
  if (!palette) await preparePalette();
  palette!.open(prefix);
}

export const pickTheme = (): Promise<void> => import('./Palette').then((module) => module.pickTheme());

export const pickProject = (): Promise<void> => import('./Palette').then((module) => module.pickProject());

export const pickLanguage = (): Promise<void> => import('./Palette').then((module) => module.pickLanguage());
