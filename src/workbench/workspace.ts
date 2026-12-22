import { create } from 'zustand';
import type { SourceLocation } from '../shared/types';
import { currentProject, onProjectClose } from '../app/project';
import { isWithin } from '../vfs/paths';
import type { FsEvent } from '../vfs/types';
import { loadWorkspaceState, saveWorkspaceState } from '../vfs/projects';
import * as model from './layout-model';
import type { EditorLayout } from './layout-model';

/** Everything about how the workspace looks right now. Kept per project. */

export const SIDE_VIEWS = ['explorer', 'search', 'projects', 'runtimes', 'github'] as const;
export type SideView = (typeof SIDE_VIEWS)[number];

export const PANEL_VIEWS = ['terminal', 'output', 'problems', 'results', 'debug'] as const;
export type PanelView = (typeof PANEL_VIEWS)[number];

export const VIEWPORTS = {
  fit: { label: 'Fit the panel', width: 0, height: 0 },
  wide: { label: 'Wide desktop, 1920 by 1080', width: 1920, height: 1080 },
  desktop: { label: 'Desktop, 1440 by 900', width: 1440, height: 900 },
  laptop: { label: 'Laptop, 1280 by 720', width: 1280, height: 720 },
  tablet: { label: 'Tablet, 820 by 1180', width: 820, height: 1180 },
  phone: { label: 'Phone, 390 by 844', width: 390, height: 844 },
} as const;
export type Viewport = keyof typeof VIEWPORTS;

export interface Workspace {
  layout: EditorLayout;
  side: { open: boolean; view: SideView; width: number };
  panel: { open: boolean; view: PanelView; height: number; maximized: boolean };
  preview: { open: boolean; width: number; viewport: Viewport; maximized: boolean };
  expanded: ReadonlySet<string>;
  /** Lines with a breakpoint, by file. */
  breakpoints: Readonly<Record<string, readonly number[]>>;
  dirty: ReadonlySet<string>;
}

const LIMITS = {
  side: { min: 180, max: 620, initial: 262 },
  panel: { min: 96, max: 1400, initial: 250 },
  preview: { min: 260, max: 2400, initial: 520 },
} as const;

const LAST_LAYOUT = 'duckcode:layout';

function defaults(): Workspace {
  const frame = readFrame(readJson(localStorageGet(LAST_LAYOUT)));
  return {
    layout: model.emptyLayout(),
    side: { ...frame.side, open: true, view: 'explorer' },
    panel: { ...frame.panel, view: 'terminal', maximized: false },
    preview: { ...frame.preview, open: false, viewport: 'fit', maximized: false },
    expanded: new Set(),
    breakpoints: {},
    dirty: new Set(),
  };
}

export const useWorkspace = create<Workspace>(defaults);

/* ---------------------------------------------------------- View states ---- */

/** Cursor and scroll position of each file in each group, as Monaco saves them. */
const viewStates = new Map<string, unknown>();

export const viewStateKey = (group: string, path: string): string => `${group}:${path}`;

export function getViewState(group: string, path: string): unknown {
  // A file that moves to another group keeps its place.
  return viewStates.get(viewStateKey(group, path)) ?? [...viewStates].find(([key]) => key.endsWith(`:${path}`))?.[1];
}

export function setViewState(group: string, path: string, state: unknown): void {
  viewStates.set(viewStateKey(group, path), state);
  scheduleSave();
}

/* ---------------------------------------------------- Load and save ------- */

let saveTimer: ReturnType<typeof setTimeout> | undefined;
let loadedFor: string | null = null;

export async function loadWorkspace(): Promise<void> {
  const { meta, fs } = currentProject();
  const saved = (await loadWorkspaceState(meta.id).catch(() => null)) as Partial<Workspace & { views: unknown }> | null;
  viewStates.clear();
  const base = defaults();
  const exists = (path: string): boolean => fs.stat(path)?.kind === 'file';
  if (saved) {
    const frame = readFrame(saved);
    useWorkspace.setState({
      ...base,
      layout: model.reviveLayout(saved.layout, exists),
      side: frame.side,
      panel: { ...frame.panel, maximized: false },
      preview: { ...frame.preview, maximized: false },
      expanded: new Set((Array.isArray(saved.expanded) ? saved.expanded : []).filter((path) => fs.exists(String(path)))),
      breakpoints: readBreakpoints(saved.breakpoints, exists),
    });
    if (typeof saved.views === 'object' && saved.views !== null) {
      for (const [key, state] of Object.entries(saved.views)) viewStates.set(key, state);
    }
  } else {
    useWorkspace.setState(base);
  }
  loadedFor = meta.id;
  const stop = useWorkspace.subscribe(scheduleSave);
  const stopFiles = fs.subscribe(followFiles);
  onProjectClose(async () => {
    stop();
    stopFiles();
    await saveWorkspace();
    loadedFor = null;
    useWorkspace.setState(defaults());
  });
}

function scheduleSave(): void {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void saveWorkspace(), 500);
}

export async function saveWorkspace(): Promise<void> {
  clearTimeout(saveTimer);
  if (!loadedFor) return;
  const { layout, side, panel, preview, expanded, breakpoints } = useWorkspace.getState();
  const open = new Set(layout.groups.flatMap((group) => group.tabs.map((tab) => viewStateKey(group.id, tab.path))));
  const state = {
    layout,
    side,
    panel,
    preview,
    expanded: [...expanded],
    breakpoints,
    views: Object.fromEntries([...viewStates].filter(([key]) => open.has(key))),
  };
  localStorageSet(LAST_LAYOUT, JSON.stringify({ side, panel, preview }));
  await saveWorkspaceState(loadedFor, state).catch(() => undefined);
}

function readFrame(value: unknown): Pick<Workspace, 'side' | 'panel' | 'preview'> {
  const source = (typeof value === 'object' && value !== null ? value : {}) as Record<string, Record<string, unknown>>;
  const size = (kind: keyof typeof LIMITS, given: unknown): number => {
    const { min, max, initial } = LIMITS[kind];
    return typeof given === 'number' && given >= min && given <= max ? given : initial;
  };
  const oneOf = <T extends string>(options: readonly T[], given: unknown, fallback: T): T =>
    options.includes(given as T) ? (given as T) : fallback;
  const { side = {}, panel = {}, preview = {} } = source;
  return {
    side: {
      open: side.open !== false,
      view: oneOf(SIDE_VIEWS, side.view, 'explorer'),
      width: size('side', side.width),
    },
    panel: {
      open: panel.open !== false,
      view: oneOf(PANEL_VIEWS, panel.view, 'terminal'),
      height: size('panel', panel.height),
      maximized: false,
    },
    preview: {
      open: preview.open === true,
      width: size('preview', preview.width),
      viewport: oneOf(Object.keys(VIEWPORTS) as Viewport[], preview.viewport, 'fit'),
      maximized: false,
    },
  };
}

function readBreakpoints(value: unknown, exists: (path: string) => boolean): Record<string, number[]> {
  if (typeof value !== 'object' || value === null) return {};
  return Object.fromEntries(
    Object.entries(value).flatMap(([path, lines]) =>
      exists(path) && Array.isArray(lines)
        ? [[path, lines.filter((line): line is number => Number.isInteger(line) && line > 0)]]
        : [],
    ),
  );
}

function readJson(text: string | null): unknown {
  try {
    return JSON.parse(text ?? 'null');
  } catch {
    return null;
  }
}

function localStorageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function localStorageSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Only the default for the next project gets lost.
  }
}

/** Tabs, open folders and breakpoints follow files that move and disappear. */
function followFiles(events: FsEvent[]): void {
  const { fs } = currentProject();
  for (const event of events) {
    if (event.type === 'move') {
      const { from, path } = event;
      const rename = (old: string): string => (isWithin(old, from) ? path + old.slice(from.length) : old);
      for (const [key, state] of [...viewStates]) {
        const split = key.indexOf(':');
        if (isWithin(key.slice(split + 1), from)) viewStates.set(`${key.slice(0, split)}:${rename(key.slice(split + 1))}`, state);
      }
      useWorkspace.setState(({ layout, expanded, breakpoints }) => ({
        layout: model.renamePaths(layout, from, path),
        expanded: new Set([...expanded].map(rename)),
        breakpoints: Object.fromEntries(Object.entries(breakpoints).map(([old, lines]) => [rename(old), lines])),
      }));
    } else if (event.type === 'delete') {
      // Deleted and written again in one go, as some programs do, is no loss.
      const gone = (path: string): boolean => isWithin(path, event.path) && !fs.exists(path);
      useWorkspace.setState(({ layout, expanded, breakpoints }) => ({
        layout: model.forgetPaths(layout, gone),
        expanded: [...expanded].some(gone) ? new Set([...expanded].filter((path) => !gone(path))) : expanded,
        breakpoints: Object.fromEntries(Object.entries(breakpoints).filter(([path]) => !gone(path))),
      }));
    }
  }
}

/* ------------------------------------------------------------- Actions ----- */

function changeLayout(change: (layout: EditorLayout) => EditorLayout): void {
  useWorkspace.setState(({ layout }) => ({ layout: change(layout) }));
}

export interface OpenFileOptions {
  location?: Pick<SourceLocation, 'line' | 'column'> & { endLine?: number; endColumn?: number };
  /** Opened with a single click: the next one takes its place. */
  temporary?: boolean;
  group?: string;
  /** Leaves the keyboard where it is, for example in the explorer. */
  keepFocus?: boolean;
}

export interface Reveal {
  path: string;
  location: OpenFileOptions['location'];
  focus: boolean;
  /** Makes two requests for the same place different. */
  at: number;
}

/** Where the editor of a group should go next. The editor picks it up when it is ready. */
export const useReveal = create<Record<string, Reveal | undefined>>(() => ({}));

export function openFile(path: string, options: OpenFileOptions = {}): void {
  const { fs } = currentProject();
  if (fs.stat(path)?.kind !== 'file') return;
  changeLayout((layout) => model.openTab(layout, path, { group: options.group, temporary: options.temporary }));
  const { layout } = useWorkspace.getState();
  useReveal.setState({
    [layout.activeGroup]: { path, location: options.location, focus: !options.keepFocus, at: performance.now() },
  });
}

/** Puts the cursor into the active editor, now or as soon as it is on screen. */
export function focusEditor(): void {
  const { layout } = useWorkspace.getState();
  const path = model.activePath(layout);
  if (path) useReveal.setState({ [layout.activeGroup]: { path, location: undefined, focus: true, at: performance.now() } });
}

export function splitEditor(path?: string, from?: string): void {
  changeLayout((layout) => model.splitGroup(layout, path, from));
  focusEditor();
}

export const activeFile = (): string | null => model.activePath(useWorkspace.getState().layout);
export const keepFile = (path: string): void => changeLayout((layout) => model.keepTab(layout, path));
export const focusFile = (group: string, path: string): void => changeLayout((layout) => model.focusTab(layout, group, path));
export const moveFileTab = (path: string, from: string, to: string, index?: number): void =>
  changeLayout((layout) => model.moveTab(layout, path, from, to, index));
export const nextFile = (step: 1 | -1): void => changeLayout((layout) => model.cycleTab(layout, step));

const closed: string[] = [];

/** Closes tabs without asking. See `closeFiles` in actions.ts for the careful way. */
export function closeTabsNow(group: string, paths: string[]): void {
  closed.push(...paths);
  changeLayout((layout) => model.closeTabs(layout, group, paths));
  focusEditor();
}

export function reopenFile(): void {
  const { fs } = currentProject();
  for (let path = closed.pop(); path; path = closed.pop()) {
    if (fs.exists(path)) return openFile(path);
  }
}

export function setGroupWeights(weights: Record<string, number>): void {
  changeLayout((layout) => ({
    ...layout,
    groups: layout.groups.map((group) => ({ ...group, weight: weights[group.id] ?? group.weight })),
  }));
}

export function showSide(view: SideView): void {
  useWorkspace.setState(({ side }) => ({ side: { ...side, view, open: true } }));
}

export function toggleSide(view?: SideView): void {
  useWorkspace.setState(({ side }) => ({
    side: view && (view !== side.view || !side.open) ? { ...side, view, open: true } : { ...side, open: !side.open },
  }));
}

export function showPanel(view: PanelView): void {
  useWorkspace.setState(({ panel }) => ({ panel: { ...panel, view, open: true } }));
}

export function togglePanel(view?: PanelView): void {
  useWorkspace.setState(({ panel }) => ({
    panel:
      view && (view !== panel.view || !panel.open)
        ? { ...panel, view, open: true }
        : { ...panel, open: !panel.open, maximized: false },
  }));
}

export function togglePreview(open?: boolean): void {
  useWorkspace.setState(({ preview }) => {
    const next = open ?? !preview.open;
    return { preview: { ...preview, open: next, maximized: next && preview.maximized } };
  });
}

export const resizeSide = (width: number): void => useWorkspace.setState(({ side }) => ({ side: { ...side, width } }));
export const resizePanel = (height: number): void =>
  useWorkspace.setState(({ panel }) => ({ panel: { ...panel, height, maximized: false } }));
export const resizePreview = (width: number): void =>
  useWorkspace.setState(({ preview }) => ({ preview: { ...preview, width } }));
export { LIMITS as SIZE_LIMITS };

export function setExpanded(paths: Iterable<string>, open: boolean): void {
  useWorkspace.setState(({ expanded }) => {
    const next = new Set(expanded);
    for (const path of paths) {
      if (open) next.add(path);
      else next.delete(path);
    }
    return { expanded: next };
  });
}

export function toggleBreakpoint(path: string, line: number): void {
  useWorkspace.setState(({ breakpoints }) => {
    const lines = breakpoints[path] ?? [];
    const next = lines.includes(line) ? lines.filter((entry) => entry !== line) : [...lines, line].sort((a, b) => a - b);
    const { [path]: _, ...others } = breakpoints;
    return { breakpoints: next.length > 0 ? { ...others, [path]: next } : others };
  });
}

export function setBreakpoints(path: string, lines: number[]): void {
  useWorkspace.setState(({ breakpoints }) => {
    const { [path]: _, ...others } = breakpoints;
    return { breakpoints: lines.length > 0 ? { ...others, [path]: [...new Set(lines)].sort((a, b) => a - b) } : others };
  });
}

/** Back to the layout every new project starts with. */
export function resetWorkspaceLayout(): void {
  useWorkspace.setState(({ layout, side, panel, preview }) => ({
    layout: { ...layout, groups: layout.groups.map((group) => ({ ...group, weight: 1 })) },
    side: { ...side, open: true, width: LIMITS.side.initial },
    panel: { ...panel, open: true, height: LIMITS.panel.initial, maximized: false },
    preview: { ...preview, width: LIMITS.preview.initial, viewport: 'fit', maximized: false },
  }));
}
