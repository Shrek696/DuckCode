import { Component, Fragment, Suspense, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { runCommand } from '../app/commands';
import { runtimes } from '../app/engine';
import { closeFiles } from '../app/files';
import { useFiles } from '../app/project';
import { useProblemPaths } from '../app/problems';
import { Waterline } from '../brand/Waterline';
import { languageForPath } from '../editor/languages';
import { Button, IconButton } from '../ui/Button';
import { FileIcon } from '../ui/FileIcon';
import { Icon } from '../ui/Icon';
import { Keys } from '../ui/Keys';
import { EmptyState, Resizer } from '../ui/layout';
import { Menu, useMenu, type MenuItem } from '../ui/Menu';
import { tip } from '../ui/Tooltip';
import { basename, dirname, extname } from '../vfs/paths';
import { CodeEditor } from './CodeEditor';
import styles from './EditorArea.module.css';
import { PATHS_TYPE } from './Explorer';
import { FileView } from './FileView';
import { MAX_GROUPS, type Group, type Tab } from './layout-model';
import {
  focusEditor,
  focusFile,
  keepFile,
  moveFileTab,
  openFile,
  setExpanded,
  setGroupWeights,
  showSide,
  splitEditor,
  useWorkspace,
} from './workspace';

const TAB_TYPE = 'application/x-duckcode-tab';

export function EditorArea() {
  const groups = useWorkspace((state) => state.layout.groups);
  const area = useRef<HTMLDivElement>(null);
  const total = groups.reduce((sum, group) => sum + group.weight, 0);

  /** Moves the border between two neighbours and leaves the others alone. */
  const resize = (index: number, width: number): void => {
    const left = groups[index]!;
    const right = groups[index + 1]!;
    const perWeight = area.current!.clientWidth / total;
    const both = left.weight + right.weight;
    const weight = Math.min(both - 160 / perWeight, Math.max(160 / perWeight, width / perWeight));
    setGroupWeights({ [left.id]: weight, [right.id]: both - weight });
  };

  return (
    <div ref={area} className={styles.area}>
      {groups.map((group, index) => (
        <Fragment key={group.id}>
          {index > 0 && (
            <Resizer
              axis="x"
              label="Width of the editors"
              value={((area.current?.clientWidth ?? 0) / total) * groups[index - 1]!.weight}
              min={160}
              max={4000}
              onChange={(width) => resize(index - 1, width)}
              onReset={() => setGroupWeights(Object.fromEntries(groups.map(({ id }) => [id, 1])))}
            />
          )}
          <EditorGroup group={group} split={groups.length < MAX_GROUPS} alone={groups.length === 1} />
        </Fragment>
      ))}
    </div>
  );
}

function EditorGroup({ group, split, alone }: { group: Group; split: boolean; alone: boolean }) {
  const isActive = useWorkspace((state) => state.layout.activeGroup === group.id);
  const fs = useFiles();
  const [drop, setDrop] = useState<'here' | 'right' | null>(null);
  const { active } = group;
  const stat = active ? fs.stat(active) : null;

  /** The right third of an editor makes a new group, the rest joins this one. */
  const onDragOver = (event: DragEvent): void => {
    const { types } = event.dataTransfer;
    if (!types.includes(TAB_TYPE) && !types.includes(PATHS_TYPE)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    const { left, width } = event.currentTarget.getBoundingClientRect();
    setDrop(split && event.clientX > left + width * 0.67 ? 'right' : 'here');
  };
  const onDrop = (event: DragEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    const side = drop;
    setDrop(null);
    const tab = event.dataTransfer.getData(TAB_TYPE);
    if (tab) {
      const { path, from } = JSON.parse(tab) as { path: string; from: string };
      if (side === 'right') {
        splitEditor(path, group.id);
        if (from !== group.id || group.tabs.length > 1) void closeFiles(from, [path]);
      } else if (from !== group.id) {
        moveFileTab(path, from, group.id);
      }
      return;
    }
    const paths = JSON.parse(event.dataTransfer.getData(PATHS_TYPE) || '[]') as string[];
    for (const path of paths) {
      if (fs.stat(path)?.kind !== 'file') continue;
      if (side === 'right') splitEditor(path, group.id);
      else openFile(path, { group: group.id });
    }
  };

  return (
    <section
      className={styles.group}
      style={{ flexGrow: group.weight }}
      data-active={(isActive && !alone) || undefined}
      aria-label={active ? basename(active) : 'Editor'}
    >
      {group.tabs.length > 0 && <TabStrip group={group} split={split} />}
      {active && <Breadcrumbs path={active} />}
      <div
        className={styles.body}
        onDragOver={onDragOver}
        onDragLeave={(event) => !event.currentTarget.contains(event.relatedTarget as Node | null) && setDrop(null)}
        onDrop={onDrop}
      >
        {active && stat && !stat.binary ? (
          <EditorBoundary key={group.id}>
            <Suspense fallback={<Loading />}>
              <CodeEditor group={group.id} path={active} />
            </Suspense>
          </EditorBoundary>
        ) : active && stat ? (
          <FileView path={active} />
        ) : (
          <NothingOpen />
        )}
        {drop && <div className={styles.drop} data-side={drop} />}
      </div>
    </section>
  );
}

function Loading() {
  return (
    <div className={styles.loading} role="status" aria-label="The editor is loading">
      <Waterline active />
    </div>
  );
}

function NothingOpen() {
  const fs = useFiles();
  const empty = fs.fileCount === 0;
  return (
    <EmptyState
      duck
      title={empty ? 'A calm pond, ready for your first file' : 'No file is open'}
      actions={
        empty ? (
          <Button variant="primary" icon="file-plus" onClick={() => runCommand('file.new')}>
            New file
          </Button>
        ) : undefined
      }
    >
      {empty ? (
        'Create a file, or drop some from your computer into the side bar.'
      ) : (
        <dl className={styles.hints}>
          <dt>Open a file</dt>
          <dd>
            <Keys combo="Ctrl+P" />
          </dd>
          <dt>Run the project</dt>
          <dd>
            <Keys combo="Ctrl+Enter" />
          </dd>
          <dt>See all commands</dt>
          <dd>
            <Keys combo="Ctrl+Shift+P" />
          </dd>
        </dl>
      )}
    </EmptyState>
  );
}

/* --------------------------------------------------------------- Tabs ---- */

function TabStrip({ group, split }: { group: Group; split: boolean }) {
  const dirty = useWorkspace((state) => state.dirty);
  const problems = useProblemPaths();
  const [insertAt, setInsertAt] = useState<number | null>(null);
  const menu = useMenu();
  const [menuPath, setMenuPath] = useState<string | null>(null);
  const names = group.tabs.map((tab) => basename(tab.path));

  const items = (path: string): MenuItem[] => {
    const paths = group.tabs.map((tab) => tab.path);
    const index = paths.indexOf(path);
    const close = (list: string[]) => () => void closeFiles(group.id, list);
    return [
      { label: 'Close', keys: 'Alt+W', onSelect: close([path]) },
      { label: 'Close the others', disabled: paths.length < 2, onSelect: close(paths.filter((entry) => entry !== path)) },
      { label: 'Close to the right', disabled: index === paths.length - 1, onSelect: close(paths.slice(index + 1)) },
      { label: 'Close all', onSelect: close(paths) },
      'separator',
      { label: 'Open on the right', icon: 'split', disabled: !split, onSelect: () => splitEditor(path, group.id) },
      { label: 'Show in the side bar', icon: 'files', onSelect: () => showSide('explorer') },
    ];
  };

  const indexFrom = (event: DragEvent, index: number): number => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    return event.clientX > left + width / 2 ? index + 1 : index;
  };
  const onDrop = (event: DragEvent): void => {
    const at = insertAt ?? group.tabs.length;
    setInsertAt(null);
    const tab = event.dataTransfer.getData(TAB_TYPE);
    if (!tab) return;
    event.preventDefault();
    event.stopPropagation();
    const { path, from } = JSON.parse(tab) as { path: string; from: string };
    moveFileTab(path, from, group.id, at);
  };

  return (
    <div className={styles.strip}>
      <div
        className={styles.tabs}
        role="tablist"
        aria-label="Open files"
        onWheel={(event) => {
          if (event.deltaY && !event.shiftKey) event.currentTarget.scrollLeft += event.deltaY;
        }}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes(TAB_TYPE)) return;
          event.preventDefault();
          if (event.target === event.currentTarget) setInsertAt(group.tabs.length);
        }}
        onDragLeave={(event) => !event.currentTarget.contains(event.relatedTarget as Node | null) && setInsertAt(null)}
        onDrop={onDrop}
      >
        {group.tabs.map((tab, index) => (
          <TabButton
            key={tab.path}
            tab={tab}
            group={group.id}
            // Two files with the same name need their folder to tell them apart.
            folder={names.indexOf(names[index]!) !== names.lastIndexOf(names[index]!) ? dirname(tab.path).slice(1) || 'project' : null}
            active={tab.path === group.active}
            dirty={dirty.has(tab.path)}
            problem={problems.get(tab.path)}
            insert={insertAt === index ? 'before' : insertAt === index + 1 && index === group.tabs.length - 1 ? 'after' : undefined}
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes(TAB_TYPE)) return;
              event.preventDefault();
              event.stopPropagation();
              setInsertAt(indexFrom(event, index));
            }}
            onMenu={(x, y) => {
              setMenuPath(tab.path);
              menu.openAt(x, y);
            }}
          />
        ))}
      </div>
      <div className={styles.stripActions}>
        <IconButton
          icon="split"
          label={split ? 'Split the editor' : `At most ${MAX_GROUPS} editors fit side by side`}
          keys={split ? 'Ctrl+\\' : undefined}
          disabled={!split}
          onClick={() => splitEditor(undefined, group.id)}
        />
      </div>
      {menu.state && menuPath && <Menu label="Tab" items={items(menuPath)} anchor={menu.state.anchor} onClose={menu.close} />}
    </div>
  );
}

interface TabButtonProps {
  tab: Tab;
  group: string;
  folder: string | null;
  active: boolean;
  dirty: boolean;
  problem?: 'error' | 'warning';
  insert?: 'before' | 'after';
  onDragOver: (event: DragEvent) => void;
  onMenu: (x: number, y: number) => void;
}

function TabButton({ tab, group, folder, active, dirty, problem, insert, onDragOver, onMenu }: TabButtonProps) {
  const name = basename(tab.path);
  const close = (): void => void closeFiles(group, [tab.path]);
  return (
    <div
      ref={(element) => {
        if (active) element?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }}
      role="tab"
      aria-selected={active}
      tabIndex={active ? 0 : -1}
      className={styles.tab}
      data-temporary={tab.temporary || undefined}
      data-dirty={dirty || undefined}
      data-problem={problem}
      data-insert={insert}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(TAB_TYPE, JSON.stringify({ path: tab.path, from: group }));
        event.dataTransfer.effectAllowed = 'move';
      }}
      onDragOver={onDragOver}
      onPointerDown={(event) => {
        if (event.button === 0) focusFile(group, tab.path);
        if (event.button === 1) event.preventDefault();
      }}
      onClick={focusEditor}
      onAuxClick={(event) => event.button === 1 && close()}
      onDoubleClick={() => keepFile(tab.path)}
      onContextMenu={(event) => {
        event.preventDefault();
        onMenu(event.clientX, event.clientY);
      }}
      onKeyDown={(event) => {
        const step = { ArrowRight: 'nextElementSibling', ArrowLeft: 'previousElementSibling' }[event.key] as
          | 'nextElementSibling'
          | 'previousElementSibling'
          | undefined;
        if (step) (event.currentTarget[step] as HTMLElement | null)?.focus();
        else if (event.key === 'Enter' || event.key === ' ') openFile(tab.path, { group });
        else if (event.key === 'Delete') close();
        else return;
        event.preventDefault();
      }}
      {...tip(tab.path.slice(1))}
    >
      <FileIcon path={tab.path} />
      <span>{name}</span>
      {folder && <small>{folder}</small>}
      <button
        type="button"
        tabIndex={-1}
        aria-label={`Close ${name}`}
        className={styles.close}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          close();
        }}
      >
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}

/* -------------------------------------------------------- Breadcrumbs ---- */

function Breadcrumbs({ path }: { path: string }) {
  const parts = path.slice(1).split('/');
  const showFolder = (index: number): void => {
    showSide('explorer');
    setExpanded(parts.slice(0, index + 1).map((_, at) => `/${parts.slice(0, at + 1).join('/')}`), true);
  };
  return (
    <div className={styles.crumbs}>
      <nav aria-label="Path">
        {parts.map((part, index) => (
          <Fragment key={index}>
            {index > 0 && <Icon name="chevron-right" size={12} />}
            {index < parts.length - 1 ? (
              <button type="button" onClick={() => showFolder(index)}>
                {part}
              </button>
            ) : (
              <span className="truncate">{part}</span>
            )}
          </Fragment>
        ))}
      </nav>
      <Capability path={path} />
    </div>
  );
}

/** Says plainly when a file is for editing only. */
function Capability({ path }: { path: string }) {
  const language = languageForPath(path);
  const runtime = runtimes().forPath(path);
  const isCode = ['rust', 'c', 'cpp', 'csharp', 'java', 'php', 'go', 'kotlin', 'swift', 'ruby', 'lua', 'dart', 'r', 'shell', 'powershell', 'bat'];
  if (runtime && !runtime.availability.ok) {
    return (
      <span className={styles.capability} {...tip(runtime.availability.reason, undefined, 'left')}>
        Can’t run in this browser
      </span>
    );
  }
  if (runtime || !isCode.includes(language.id) || extname(path) === '.h') return null;
  return (
    <button
      type="button"
      className={styles.capability}
      onClick={() => showSide('runtimes')}
      {...tip(`DuckCode highlights ${language.name} but can’t run it`, undefined, 'left')}
    >
      Editing only
    </button>
  );
}

/** The editor is a big download. If it fails, the rest of the app keeps working. */
class EditorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <EmptyState
        title="The editor could not be loaded"
        actions={
          <Button variant="primary" icon="refresh" onClick={() => location.reload()}>
            Reload
          </Button>
        }
      >
        Check your connection and reload the page. Your files are stored in this browser and are safe.
      </EmptyState>
    );
  }
}
