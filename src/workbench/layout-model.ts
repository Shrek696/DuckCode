import { isWithin } from '../vfs/paths';

/**
 * Which files are open where, as plain data. Every operation returns a new
 * value and never touches the DOM, so the rules can be tested by themselves.
 */
export interface Tab {
  path: string;
  /** Opened with a single click: the next one takes its place. */
  temporary?: boolean;
}

export interface Group {
  id: string;
  tabs: Tab[];
  active: string | null;
  /** Most recently used first. Decides what shows after closing a tab. */
  recent: string[];
  /** Share of the width. */
  weight: number;
}

export interface EditorLayout {
  groups: Group[];
  activeGroup: string;
}

export const MAX_GROUPS = 3;

export function emptyLayout(): EditorLayout {
  return { groups: [{ id: 'g1', tabs: [], active: null, recent: [], weight: 1 }], activeGroup: 'g1' };
}

export function activeGroup(layout: EditorLayout): Group {
  return layout.groups.find((group) => group.id === layout.activeGroup) ?? layout.groups[0]!;
}

export function activePath(layout: EditorLayout): string | null {
  return activeGroup(layout).active;
}

export function openPaths(layout: EditorLayout): Set<string> {
  return new Set(layout.groups.flatMap((group) => group.tabs.map((tab) => tab.path)));
}

interface OpenOptions {
  group?: string;
  temporary?: boolean;
  /** Position in the tab strip. Next to the active tab by default. */
  index?: number;
}

export function openTab(layout: EditorLayout, path: string, options: OpenOptions = {}): EditorLayout {
  const target = layout.groups.find((group) => group.id === options.group) ?? activeGroup(layout);
  const existing = target.tabs.find((tab) => tab.path === path);
  let tabs: Tab[];
  if (existing) {
    tabs = options.temporary ? target.tabs : target.tabs.map((tab) => (tab === existing ? { path } : tab));
  } else {
    const kept = options.temporary ? target.tabs.filter((tab) => !tab.temporary) : target.tabs;
    const replaced = target.tabs.findIndex((tab) => tab.temporary);
    const activeIndex = kept.findIndex((tab) => tab.path === target.active);
    const index =
      options.index ??
      (options.temporary && replaced >= 0 ? replaced : activeIndex < 0 ? kept.length : activeIndex + 1);
    tabs = [...kept];
    tabs.splice(Math.min(index, kept.length), 0, options.temporary ? { path, temporary: true } : { path });
  }
  return { ...withGroup(layout, { ...target, tabs, ...use(target, tabs, path) }), activeGroup: target.id };
}

/** Marks a temporary tab as here to stay. */
export function keepTab(layout: EditorLayout, path: string): EditorLayout {
  if (!layout.groups.some((group) => group.tabs.some((tab) => tab.path === path && tab.temporary))) return layout;
  return {
    ...layout,
    groups: layout.groups.map((group) => ({
      ...group,
      tabs: group.tabs.map((tab) => (tab.path === path ? { path } : tab)),
    })),
  };
}

export function focusTab(layout: EditorLayout, groupId: string, path: string): EditorLayout {
  const group = layout.groups.find((entry) => entry.id === groupId);
  if (!group?.tabs.some((tab) => tab.path === path)) return layout;
  if (group.active === path && layout.activeGroup === groupId) return layout;
  return { ...withGroup(layout, { ...group, ...use(group, group.tabs, path) }), activeGroup: groupId };
}

export function closeTabs(layout: EditorLayout, groupId: string, paths: Iterable<string>): EditorLayout {
  const group = layout.groups.find((entry) => entry.id === groupId);
  if (!group) return layout;
  const closing = new Set(paths);
  const tabs = group.tabs.filter((tab) => !closing.has(tab.path));
  if (tabs.length === group.tabs.length) return layout;
  const recent = group.recent.filter((path) => !closing.has(path));
  const active = group.active && !closing.has(group.active) ? group.active : (recent[0] ?? tabs.at(-1)?.path ?? null);
  return dropEmptyGroups(withGroup(layout, { ...group, tabs, recent, active }));
}

/** Shows the active file a second time, in a new group on the right. */
export function splitGroup(layout: EditorLayout, path?: string, from = layout.activeGroup): EditorLayout {
  const index = layout.groups.findIndex((group) => group.id === from);
  const source = layout.groups[index];
  const shown = path ?? source?.active;
  if (!source || !shown || layout.groups.length >= MAX_GROUPS) return layout;
  const group: Group = {
    id: freeId(layout),
    tabs: [{ path: shown }],
    active: shown,
    recent: [shown],
    weight: source.weight / 2,
  };
  const groups = [...layout.groups];
  groups[index] = { ...source, weight: source.weight / 2 };
  groups.splice(index + 1, 0, group);
  return { groups, activeGroup: group.id };
}

/** Drags a tab to another place, within its group or into another one. */
export function moveTab(
  layout: EditorLayout,
  path: string,
  from: string,
  to: string,
  index?: number,
): EditorLayout {
  const source = layout.groups.find((group) => group.id === from);
  if (!source?.tabs.some((tab) => tab.path === path)) return layout;
  if (from === to) {
    const old = source.tabs.findIndex((tab) => tab.path === path);
    const tabs = source.tabs.filter((tab) => tab.path !== path);
    const place = index === undefined ? tabs.length : index > old ? index - 1 : index;
    tabs.splice(place, 0, { path });
    return { ...withGroup(layout, { ...source, tabs, ...use(source, tabs, path) }), activeGroup: from };
  }
  return closeTabs(openTab(layout, path, { group: to, index }), from, [path]);
}

export function cycleTab(layout: EditorLayout, step: 1 | -1): EditorLayout {
  const group = activeGroup(layout);
  if (group.tabs.length < 2) return layout;
  const index = group.tabs.findIndex((tab) => tab.path === group.active);
  const next = group.tabs[(index + step + group.tabs.length) % group.tabs.length]!;
  return focusTab(layout, group.id, next.path);
}

/** Follows a file or folder that was moved or renamed. */
export function renamePaths(layout: EditorLayout, from: string, to: string): EditorLayout {
  const rename = (path: string): string => (isWithin(path, from) ? to + path.slice(from.length) : path);
  if (![...openPaths(layout)].some((path) => isWithin(path, from))) return layout;
  return {
    ...layout,
    groups: layout.groups.map((group) => ({
      ...group,
      tabs: group.tabs.map((tab) => ({ ...tab, path: rename(tab.path) })),
      active: group.active && rename(group.active),
      recent: group.recent.map(rename),
    })),
  };
}

/** Closes what was deleted, everywhere. */
export function forgetPaths(layout: EditorLayout, gone: (path: string) => boolean): EditorLayout {
  return layout.groups.reduce(
    (result, group) => closeTabs(result, group.id, group.tabs.map((tab) => tab.path).filter(gone)),
    layout,
  );
}

/** Rebuilds a layout from storage and keeps only what still makes sense. */
export function reviveLayout(value: unknown, exists: (path: string) => boolean): EditorLayout {
  const source = value as Partial<EditorLayout> | null | undefined;
  if (!Array.isArray(source?.groups)) return emptyLayout();
  const groups: Group[] = [];
  for (const raw of source.groups.slice(0, MAX_GROUPS) as Partial<Group>[]) {
    if (typeof raw !== 'object' || raw === null || !Array.isArray(raw.tabs)) continue;
    const seen = new Set<string>();
    const tabs = raw.tabs
      .filter((tab) => {
        const path = (tab as Partial<Tab> | null)?.path;
        if (typeof path !== 'string' || seen.has(path) || !exists(path)) return false;
        seen.add(path);
        return true;
      })
      .map((tab): Tab => (tab.temporary ? { path: tab.path, temporary: true } : { path: tab.path }));
    if (tabs.length === 0) continue;
    const active = typeof raw.active === 'string' && seen.has(raw.active) ? raw.active : tabs[0]!.path;
    const recent = (Array.isArray(raw.recent) ? raw.recent : []).filter((path) => seen.has(path) && path !== active);
    const weight = typeof raw.weight === 'number' && raw.weight > 0 && raw.weight < 100 ? raw.weight : 1;
    groups.push({ id: `g${groups.length + 1}`, tabs, active, recent: [active, ...recent], weight });
  }
  if (groups.length === 0) return emptyLayout();
  const activeIndex = source.groups.findIndex((group) => group?.id === source.activeGroup);
  return { groups, activeGroup: (groups[activeIndex] ?? groups[0]!).id };
}

function use(group: Group, tabs: Tab[], path: string): Pick<Group, 'active' | 'recent'> {
  const open = new Set(tabs.map((tab) => tab.path));
  return { active: path, recent: [path, ...group.recent.filter((entry) => entry !== path && open.has(entry))] };
}

function withGroup(layout: EditorLayout, next: Group): EditorLayout {
  return { ...layout, groups: layout.groups.map((group) => (group.id === next.id ? next : group)) };
}

function dropEmptyGroups(layout: EditorLayout): EditorLayout {
  if (layout.groups.length === 1) return layout;
  const groups = layout.groups.filter((group) => group.tabs.length > 0);
  if (groups.length === layout.groups.length) return layout;
  if (groups.length === 0) return emptyLayout();
  const stillThere = groups.some((group) => group.id === layout.activeGroup);
  const index = layout.groups.findIndex((group) => group.id === layout.activeGroup);
  return { groups, activeGroup: stillThere ? layout.activeGroup : groups[Math.max(0, Math.min(index, groups.length) - 1)]!.id };
}

function freeId(layout: EditorLayout): string {
  for (let n = 1; ; n++) if (!layout.groups.some((group) => group.id === `g${n}`)) return `g${n}`;
}
