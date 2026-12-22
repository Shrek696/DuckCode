import { describe, expect, it } from 'vitest';
import {
  activePath,
  closeTabs,
  cycleTab,
  emptyLayout,
  focusTab,
  forgetPaths,
  keepTab,
  moveTab,
  openTab,
  renamePaths,
  reviveLayout,
  splitGroup,
  type EditorLayout,
} from '../../../src/workbench/layout-model';

const open = (...paths: string[]): EditorLayout => paths.reduce((layout, path) => openTab(layout, path), emptyLayout());
const tabs = (layout: EditorLayout, group = 0): string[] => layout.groups[group]!.tabs.map((tab) => tab.path);

describe('tabs', () => {
  it('opens next to the active tab and never twice in a group', () => {
    let layout = open('/a', '/b', '/c');
    layout = focusTab(layout, 'g1', '/a');
    layout = openTab(layout, '/d');
    expect(tabs(layout)).toEqual(['/a', '/d', '/b', '/c']);
    layout = openTab(layout, '/c');
    expect(tabs(layout)).toEqual(['/a', '/d', '/b', '/c']);
    expect(activePath(layout)).toBe('/c');
  });

  it('replaces a temporary tab in place, until it is kept', () => {
    let layout = open('/a');
    layout = openTab(layout, '/b', { temporary: true });
    layout = openTab(layout, '/c', { temporary: true });
    expect(tabs(layout)).toEqual(['/a', '/c']);
    layout = keepTab(layout, '/c');
    layout = openTab(layout, '/d', { temporary: true });
    expect(tabs(layout)).toEqual(['/a', '/c', '/d']);
    // Looking at an open file again must not make it temporary.
    layout = openTab(layout, '/a', { temporary: true });
    expect(layout.groups[0]!.tabs[0]).toEqual({ path: '/a' });
  });

  it('goes back to the file used before when a tab closes', () => {
    let layout = open('/a', '/b', '/c');
    layout = focusTab(layout, 'g1', '/a');
    layout = focusTab(layout, 'g1', '/c');
    layout = closeTabs(layout, 'g1', ['/c']);
    expect(activePath(layout)).toBe('/a');
    layout = closeTabs(layout, 'g1', ['/a', '/b']);
    expect(activePath(layout)).toBeNull();
    expect(layout.groups).toHaveLength(1);
  });

  it('cycles through tabs in both directions', () => {
    const layout = focusTab(open('/a', '/b', '/c'), 'g1', '/c');
    expect(activePath(cycleTab(layout, 1))).toBe('/a');
    expect(activePath(cycleTab(layout, -1))).toBe('/b');
  });
});

describe('groups', () => {
  it('splits up to three times and removes groups that ran empty', () => {
    let layout = splitGroup(open('/a', '/b'));
    expect(layout.groups.map((group) => group.active)).toEqual(['/b', '/b']);
    expect(layout.groups.map((group) => group.weight)).toEqual([0.5, 0.5]);
    layout = splitGroup(splitGroup(layout));
    expect(layout.groups).toHaveLength(3);
    layout = closeTabs(layout, layout.groups[1]!.id, ['/b']);
    expect(layout.groups).toHaveLength(2);
    expect(layout.groups.some((group) => group.id === layout.activeGroup)).toBe(true);
  });

  it('moves tabs within and between groups', () => {
    let layout = open('/a', '/b', '/c');
    layout = moveTab(layout, '/a', 'g1', 'g1', 3);
    expect(tabs(layout)).toEqual(['/b', '/c', '/a']);
    layout = moveTab(layout, '/a', 'g1', 'g1', 0);
    expect(tabs(layout)).toEqual(['/a', '/b', '/c']);
    layout = splitGroup(layout, '/c');
    layout = moveTab(layout, '/a', 'g1', 'g2', 0);
    expect(tabs(layout, 0)).toEqual(['/b', '/c']);
    expect(tabs(layout, 1)).toEqual(['/a', '/c']);
    expect(layout.activeGroup).toBe('g2');
  });
});

describe('files that change', () => {
  it('follows renames of files and folders', () => {
    let layout = splitGroup(open('/src/a.ts', '/src-old/b.ts'));
    layout = renamePaths(layout, '/src', '/lib');
    expect(tabs(layout)).toEqual(['/lib/a.ts', '/src-old/b.ts']);
    expect(layout.groups[0]!.recent).toContain('/lib/a.ts');
  });

  it('closes deleted files in every group', () => {
    const layout = forgetPaths(splitGroup(open('/a', '/dir/b')), (path) => path.startsWith('/dir'));
    expect(layout.groups).toHaveLength(1);
    expect(tabs(layout)).toEqual(['/a']);
  });
});

describe('reviveLayout', () => {
  const exists = (path: string): boolean => path !== '/gone';

  it('restores a saved layout', () => {
    const saved = splitGroup(open('/a', '/b'));
    expect(reviveLayout(JSON.parse(JSON.stringify(saved)), exists)).toEqual(saved);
  });

  it('survives anything found in storage', () => {
    const broken: unknown[] = [
      null,
      42,
      'x',
      {},
      { groups: 'no' },
      { groups: [null, 5, {}, { tabs: [null, {}, { path: 7 }] }] },
      { groups: [{ tabs: [{ path: '/gone' }] }], activeGroup: 'g9' },
    ];
    for (const value of broken) expect(reviveLayout(value, exists)).toEqual(emptyLayout());
    const partly = reviveLayout(
      { groups: [{ id: 'x', tabs: [{ path: '/gone' }, { path: '/a' }, { path: '/a' }], active: '/gone', weight: -1 }], activeGroup: 'x' },
      exists,
    );
    expect(partly).toEqual(openTab(emptyLayout(), '/a'));
  });
});
