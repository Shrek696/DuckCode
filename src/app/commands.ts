import { THEMES } from '../design/themes';
import { updateSettings, useSettings } from '../settings/settings';
import type { MenuItem } from '../ui/Menu';
import { dirname } from '../vfs/paths';
import {
  activeFile,
  nextFile,
  reopenFile,
  resetWorkspaceLayout,
  showSide,
  splitEditor,
  toggleBreakpoint,
  togglePanel,
  togglePreview,
  toggleSide,
  useWorkspace,
} from '../workbench/workspace';
import { pickFolder, pickZip } from './create';
import { activeEditor, openDocuments, runEditorAction, saveAll } from './editor-service';
import { clearPreviewMessages, currentTarget, getTerminal, refreshPage, showPage, usePreview, useTerminalBusy } from './engine';
import { run, runSelection, stop } from './execute';
import { closeFiles, download, exportProject, importFiles } from './files';
import {
  openGitHubImport,
  openNewProject,
  openPalette,
  openPrivacy,
  openProjectSettings,
  openRecovery,
  openSettings,
  openShortcuts,
  pickProject,
  pickTheme,
} from './open';
import { currentProject, goHome, useProjectStore } from './project';
import { clearRuns, isRunning } from './runs';

/**
 * Every action of the app, once. Menus, the command palette, the shortcut
 * reference and the keyboard all read this list, so they can't disagree.
 */
export type CommandGroup = 'File' | 'Edit' | 'Selection' | 'View' | 'Go' | 'Run' | 'Project' | 'Help';

export interface Command {
  id: string;
  title: string;
  group: CommandGroup;
  /** Shortcuts, most familiar first. "Ctrl" means the command key on a Mac. */
  keys?: string[];
  /** Commands of the editor: it handles their shortcuts by itself. */
  editor?: string;
  enabled?: () => boolean;
  checked?: () => boolean;
  run(): void;
}

const inProject = (): boolean => useProjectStore.getState().status === 'open';
const hasFile = (): boolean => inProject() && activeFile() !== null;
const hasEditor = (): boolean => inProject() && activeEditor() !== null;

const command = (
  id: string,
  group: CommandGroup,
  title: string,
  keys: string[],
  run: () => unknown,
  options: Pick<Command, 'enabled' | 'checked'> = {},
): Command => ({ id, group, title, keys, enabled: inProject, ...options, run: () => void run() });

/** Handled by Monaco. Listed so that people can find them and their keys. */
const inEditor = (action: string, group: CommandGroup, title: string, ...keys: string[]): Command => ({
  id: action,
  group,
  title,
  keys,
  editor: action,
  enabled: hasEditor,
  run: () => runEditorAction(action),
});

const always = { enabled: () => true };
const withFile = { enabled: hasFile };

export const COMMANDS: readonly Command[] = [
  /* File */
  command('file.new', 'File', 'New file', ['Alt+N'], () => startNew('file')),
  command('folder.new', 'File', 'New folder', ['Alt+Shift+N'], () => startNew('folder')),
  command('file.open', 'File', 'Open file', ['Ctrl+P'], () => openPalette('')),
  command('file.save', 'File', 'Save', ['Ctrl+S'], save, withFile),
  command('file.saveAll', 'File', 'Save all', ['Ctrl+Shift+S'], saveAll),
  command('file.close', 'File', 'Close file', ['Alt+W'], () => closeActive(), withFile),
  command('file.closeAll', 'File', 'Close all files', [], closeAll, withFile),
  command('file.reopen', 'File', 'Reopen closed file', ['Alt+Shift+W'], reopenFile),
  command('file.import', 'File', 'Import files', [], () => importFiles('/')),
  command('folder.import', 'File', 'Import a folder', [], () => importFiles('/', true)),
  command('file.download', 'File', 'Download this file', [], () => download([activeFile()!]), withFile),

  /* Edit */
  inEditor('undo', 'Edit', 'Undo', 'Ctrl+Z'),
  inEditor('redo', 'Edit', 'Redo', 'Ctrl+Y'),
  inEditor('editor.action.clipboardCutAction', 'Edit', 'Cut', 'Ctrl+X'),
  inEditor('editor.action.clipboardCopyAction', 'Edit', 'Copy', 'Ctrl+C'),
  inEditor('editor.action.clipboardPasteAction', 'Edit', 'Paste', 'Ctrl+V'),
  inEditor('actions.find', 'Edit', 'Find', 'Ctrl+F'),
  inEditor('editor.action.startFindReplaceAction', 'Edit', 'Replace', 'Ctrl+H'),
  command('search.files', 'Edit', 'Search in all files', ['Ctrl+Shift+F'], () => openSearch(false)),
  command('search.replace', 'Edit', 'Replace in all files', ['Ctrl+Shift+H'], () => openSearch(true)),
  inEditor('editor.action.formatDocument', 'Edit', 'Format document', 'Shift+Alt+F'),
  inEditor('editor.action.formatSelection', 'Edit', 'Format selection'),
  inEditor('editor.action.commentLine', 'Edit', 'Turn lines into comments', 'Ctrl+/'),
  inEditor('editor.action.rename', 'Edit', 'Rename symbol', 'F2'),
  inEditor('editor.action.quickFix', 'Edit', 'Show quick fixes', 'Ctrl+.'),
  inEditor('editor.action.triggerSuggest', 'Edit', 'Show suggestions', 'Ctrl+Space'),
  inEditor('editor.action.moveLinesUpAction', 'Edit', 'Move line up', 'Alt+Up'),
  inEditor('editor.action.moveLinesDownAction', 'Edit', 'Move line down', 'Alt+Down'),
  inEditor('editor.action.copyLinesDownAction', 'Edit', 'Copy line down', 'Shift+Alt+Down'),
  inEditor('editor.action.deleteLines', 'Edit', 'Delete line', 'Ctrl+Shift+K'),

  /* Selection */
  inEditor('editor.action.addSelectionToNextFindMatch', 'Selection', 'Add the next match to the selection', 'Ctrl+D'),
  inEditor('editor.action.selectHighlights', 'Selection', 'Select every match', 'Ctrl+Shift+L'),
  inEditor('editor.action.insertCursorAbove', 'Selection', 'Add a cursor above', 'Ctrl+Alt+Up'),
  inEditor('editor.action.insertCursorBelow', 'Selection', 'Add a cursor below', 'Ctrl+Alt+Down'),
  inEditor('editor.action.smartSelect.expand', 'Selection', 'Expand the selection', 'Shift+Alt+Right'),
  inEditor('editor.action.smartSelect.shrink', 'Selection', 'Shrink the selection', 'Shift+Alt+Left'),

  /* View */
  command('palette', 'View', 'All commands', ['Ctrl+Shift+P', 'F1'], () => openPalette('>'), always),
  command('view.explorer', 'View', 'Files', ['Ctrl+Shift+E'], () => showSide('explorer')),
  command('view.projects', 'View', 'Projects and recovery', [], () => showSide('projects')),
  command('view.runtimes', 'View', 'Languages', [], () => showSide('runtimes')),
  command('view.side', 'View', 'Side bar', ['Ctrl+B'], () => toggleSide(), {
    enabled: inProject,
    checked: () => useWorkspace.getState().side.open,
  }),
  command('view.preview', 'View', 'Preview', ['Ctrl+Shift+B'], togglePreviewPane, {
    enabled: inProject,
    checked: () => useWorkspace.getState().preview.open,
  }),
  command('view.panel', 'View', 'Bottom panel', ['Ctrl+J'], () => togglePanel(), {
    enabled: inProject,
    checked: () => useWorkspace.getState().panel.open,
  }),
  command('view.terminal', 'View', 'Terminal', ['Ctrl+`'], toggleTerminal),
  command('view.output', 'View', 'Output', ['Ctrl+Shift+U'], () => togglePanel('output')),
  command('view.problems', 'View', 'Problems', ['Ctrl+Shift+M'], () => togglePanel('problems')),
  command('view.results', 'View', 'SQL results', [], () => togglePanel('results')),
  command('view.split', 'View', 'Split the editor', ['Ctrl+\\'], () => splitEditor(), withFile),
  command('view.wrap', 'View', 'Wrap long lines', ['Alt+Z'], () => updateSettings({ wordWrap: !useSettings.getState().wordWrap }), {
    enabled: () => true,
    checked: () => useSettings.getState().wordWrap,
  }),
  command('view.minimap', 'View', 'Minimap', [], () => updateSettings({ minimap: !useSettings.getState().minimap }), {
    enabled: () => true,
    checked: () => useSettings.getState().minimap,
  }),
  command('view.larger', 'View', 'Larger code', [], () => zoom(1), always),
  command('view.smaller', 'View', 'Smaller code', [], () => zoom(-1), always),
  command('view.theme', 'View', 'Change theme', [], pickTheme, always),
  command('view.reset', 'View', 'Reset the layout', [], resetWorkspaceLayout),
  inEditor('editor.foldAll', 'View', 'Fold everything'),
  inEditor('editor.unfoldAll', 'View', 'Unfold everything'),

  /* Go */
  command('go.line', 'Go', 'Go to line', ['Ctrl+G'], () => openPalette(':'), withFile),
  inEditor('editor.action.quickOutline', 'Go', 'Go to symbol in this file', 'Ctrl+Shift+O'),
  inEditor('editor.action.revealDefinition', 'Go', 'Go to definition', 'F12'),
  inEditor('editor.action.peekDefinition', 'Go', 'Peek at the definition', 'Alt+F12'),
  inEditor('editor.action.goToReferences', 'Go', 'Find all references', 'Shift+F12'),
  inEditor('editor.action.marker.nextInFiles', 'Go', 'Next problem', 'F8'),
  inEditor('editor.action.marker.prevInFiles', 'Go', 'Previous problem', 'Shift+F8'),
  command('go.nextFile', 'Go', 'Next file', ['Alt+PageDown'], () => nextFile(1), withFile),
  command('go.previousFile', 'Go', 'Previous file', ['Alt+PageUp'], () => nextFile(-1), withFile),
  command('go.editor', 'Go', 'Put the cursor in the editor', [], () => activeEditor()?.focus(), withFile),

  /* Run */
  command('run.start', 'Run', 'Run', ['Ctrl+Enter'], run),
  command('run.stop', 'Run', 'Stop', ['Ctrl+Shift+Enter'], stop, { enabled: canStop }),
  command('run.selection', 'Run', 'Run the selection', ['Alt+Enter'], runSelection, { enabled: hasEditor }),
  command('run.breakpoint', 'Run', 'Switch a breakpoint on or off', ['F9'], breakpointHere, { enabled: hasEditor }),
  command('run.refresh', 'Run', 'Refresh the preview', ['Alt+R'], refreshPage, {
    enabled: () => inProject() && usePreview.getState().page !== null,
  }),
  command('run.clear', 'Run', 'Clear the output', [], clearOutput),

  /* Project */
  command('project.switch', 'Project', 'Switch project', ['Ctrl+O'], pickProject, always),
  command('project.new', 'Project', 'New project', [], () => openNewProject(), always),
  command('project.folder', 'Project', 'Open a folder as a project', [], pickFolder, always),
  command('project.zip', 'Project', 'Import a ZIP file', [], pickZip, always),
  command('project.github', 'Project', 'Import from GitHub', [], () => openGitHubImport(), always),
  command('project.export', 'Project', 'Export the project as ZIP', [], exportProject),
  command('project.settings', 'Project', 'Project settings', [], openProjectSettings),
  command('project.recovery', 'Project', 'Deleted files and backups', [], openRecovery),
  command('project.close', 'Project', 'Close the project', [], goHome),

  /* Help */
  command('settings', 'Help', 'Settings', ['Ctrl+,'], () => openSettings(), always),
  command('help.shortcuts', 'Help', 'Keyboard shortcuts', ['Shift+F1'], openShortcuts, always),
  command('help.privacy', 'Help', 'Privacy and your data', [], openPrivacy, always),
  command('help.source', 'Help', 'DuckCode on GitHub', [], openRepository, always),
];

const byId = new Map(COMMANDS.map((entry) => [entry.id, entry]));

export function getCommand(id: string): Command {
  return byId.get(id)!;
}

export function runCommand(id: string): void {
  const entry = getCommand(id);
  if (entry.enabled?.() !== false) entry.run();
}

/** Menu entries from command ids. "-" draws a line. */
export function menuItems(ids: string[]): MenuItem[] {
  return ids.map((id) => {
    if (id === '-') return 'separator';
    const { title, keys, enabled, checked, run: onSelect } = getCommand(id);
    return { label: title, keys: keys?.[0], disabled: enabled?.() === false, checked: checked?.(), onSelect };
  });
}

/** All themes as menu entries. */
export function themeItems(): MenuItem[] {
  const { theme } = useSettings.getState();
  return THEMES.map(({ id, name }) => ({ label: name, checked: id === theme, onSelect: () => updateSettings({ theme: id }) }));
}

export const REPOSITORY = 'https://github.com/Shrek696/DuckCode';

export function openRepository(): void {
  window.open(REPOSITORY, '_blank', 'noopener,noreferrer');
}

function canStop(): boolean {
  const { state } = usePreview.getState();
  return isRunning() || useTerminalBusy.getState().busy || (state !== 'idle' && state !== 'stopped');
}

/** Lets the explorer show a name field for the new file. */
export type NewItem = { kind: 'file' | 'folder'; dir: string };
const newItemListeners = new Set<(item: NewItem) => void>();

export function onNewItem(listener: (item: NewItem) => void): () => void {
  newItemListeners.add(listener);
  return () => newItemListeners.delete(listener);
}

export function startNew(kind: NewItem['kind'], dir?: string): void {
  showSide('explorer');
  const active = activeFile();
  // The explorer may have to appear first.
  requestAnimationFrame(() => {
    for (const listener of newItemListeners) listener({ kind, dir: dir ?? (active ? dirname(active) : '/') });
  });
}

const searchListeners = new Set<(replace: boolean, query: string) => void>();

export function onSearchRequest(listener: (replace: boolean, query: string) => void): () => void {
  searchListeners.add(listener);
  return () => searchListeners.delete(listener);
}

function openSearch(replace: boolean): void {
  const editor = activeEditor();
  const selection = editor?.getSelection();
  const selected = selection && !selection.isEmpty() && selection.startLineNumber === selection.endLineNumber;
  const query = selected ? (editor?.getModel()?.getValueInRange(selection) ?? '') : '';
  showSide('search');
  requestAnimationFrame(() => {
    for (const listener of searchListeners) listener(replace, query);
  });
}

async function save(): Promise<void> {
  const path = activeFile();
  const editor = activeEditor();
  if (!path) return;
  if (useSettings.getState().formatOnSave && editor?.getModel()?.uri.path === path) {
    await editor.getAction('editor.action.formatDocument')?.run();
  }
  openDocuments()?.save(path);
  await currentProject().fs.flush();
}

function closeActive(): Promise<void> {
  const { layout } = useWorkspace.getState();
  const path = activeFile();
  return path ? closeFiles(layout.activeGroup, [path]) : Promise.resolve();
}

async function closeAll(): Promise<void> {
  for (const group of useWorkspace.getState().layout.groups) {
    await closeFiles(group.id, group.tabs.map((tab) => tab.path));
  }
}

function toggleTerminal(): void {
  const { panel } = useWorkspace.getState();
  togglePanel('terminal');
  if (!panel.open || panel.view !== 'terminal') void getTerminal().then((terminal) => terminal.focus());
  else activeEditor()?.focus();
}

function togglePreviewPane(): void {
  const { preview } = useWorkspace.getState();
  if (preview.open) return togglePreview(false);
  const target = currentTarget();
  void showPage(target.kind === 'page' ? target.path : undefined);
}

function zoom(step: number): void {
  const { fontSize, terminalFontSize } = useSettings.getState();
  updateSettings({
    fontSize: Math.min(32, Math.max(8, fontSize + step)),
    terminalFontSize: Math.min(28, Math.max(8, terminalFontSize + step)),
  });
}

function breakpointHere(): void {
  const editor = activeEditor();
  const path = editor?.getModel()?.uri.path;
  const line = editor?.getPosition()?.lineNumber;
  if (path && line) toggleBreakpoint(path, line);
}

function clearOutput(): void {
  const { panel, preview } = useWorkspace.getState();
  if (panel.view === 'terminal') void getTerminal().then((terminal) => terminal.clear());
  clearRuns();
  if (preview.open) clearPreviewMessages();
}
