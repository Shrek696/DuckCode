import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { onNewItem, startNew } from '../app/commands';
import { runnable } from '../app/engine';
import { runProgram } from '../app/execute';
import {
  addPicked,
  checkName,
  createFile,
  createFolder,
  download,
  duplicate,
  importFiles,
  parents,
  place,
  remove,
  rename,
  report,
} from '../app/files';
import { hasFiles, readDropped } from '../app/pick-files';
import { useProblemPaths } from '../app/problems';
import { useFiles, useProject } from '../app/project';
import { Button, IconButton } from '../ui/Button';
import { FileIcon } from '../ui/FileIcon';
import { Icon } from '../ui/Icon';
import { EmptyState } from '../ui/layout';
import { Menu, useMenu, type MenuItem } from '../ui/Menu';
import { toast } from '../ui/toast';
import { useVirtualRows } from '../ui/virtual';
import { basename, dirname, isWithin } from '../vfs/paths';
import type { FileKind, ProjectFs } from '../vfs/types';
import styles from './Explorer.module.css';
import { SideHeader } from './SideHeader';
import { activeFile, openFile, setExpanded, splitEditor, useWorkspace } from './workspace';

/** Dragged paths carry this type, so editor groups can accept them too. */
export const PATHS_TYPE = 'application/x-duckcode-paths';

const ROW = 26;

interface Row {
  path: string;
  name: string;
  kind: FileKind;
  depth: number;
}

/** A name field in the tree: for something new, or for an existing row. */
type Draft = { kind: 'file' | 'folder'; dir: string } | { kind: 'rename'; path: string };

export function Explorer() {
  const fs = useFiles();
  const { meta } = useProject();
  const expanded = useWorkspace((state) => state.expanded);
  const dirty = useWorkspace((state) => state.dirty);
  const active = useWorkspace((state) => state.layout.groups.find((group) => group.id === state.layout.activeGroup)?.active ?? null);
  const problems = useProblemPaths();

  const [draft, setDraft] = useState<Draft | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [cursor, setCursor] = useState<string | null>(null);
  const [clipboard, setClipboard] = useState<{ paths: string[]; cut: boolean } | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const anchor = useRef<string | null>(null);
  const typed = useRef({ text: '', at: 0 });
  const menu = useMenu();
  const menuFor = useRef<string | null>(null);

  const rows = useMemo(() => visibleRows(fs, expanded), [fs, fs.version, expanded]);
  const draftIndex =
    draft && draft.kind !== 'rename' ? (draft.dir === '/' ? 0 : rows.findIndex((row) => row.path === draft.dir) + 1) : -1;
  const count = rows.length + (draftIndex >= 0 ? 1 : 0);
  const list = useVirtualRows(count, ROW);
  const { scroller, reveal } = list;

  /* -------------------------------------------------------- Selection ----- */

  const indexOf = (path: string | null): number => rows.findIndex((row) => row.path === path);

  const select = useCallback((path: string, mode: 'only' | 'toggle' | 'range' = 'only') => {
    setCursor(path);
    if (mode === 'only') {
      anchor.current = path;
      setSelected(new Set([path]));
    } else if (mode === 'toggle') {
      anchor.current = path;
      setSelected((previous) => {
        const next = new Set(previous);
        if (!next.delete(path)) next.add(path);
        return next;
      });
    } else {
      const from = rows.findIndex((row) => row.path === anchor.current);
      const to = rows.findIndex((row) => row.path === path);
      if (from < 0) return setSelected(new Set([path]));
      setSelected(new Set(rows.slice(Math.min(from, to), Math.max(from, to) + 1).map((row) => row.path)));
    }
  }, [rows]);

  /** What an action applies to: the whole selection, if the row is part of it. */
  const targets = (path: string | null): string[] =>
    path && !selected.has(path) ? [path] : selected.size > 0 ? [...selected].filter((entry) => fs.exists(entry)) : [];

  const folderOf = (path: string | null): string =>
    !path ? '/' : fs.stat(path)?.kind === 'dir' ? path : dirname(path);

  // The open file is always findable in the tree.
  useEffect(() => {
    if (!active) return;
    const closed = parents(active).filter((dir) => !useWorkspace.getState().expanded.has(dir));
    if (closed.length > 0) setExpanded(closed, true);
    setSelected((previous) => (previous.size > 1 && previous.has(active) ? previous : new Set([active])));
    setCursor(active);
    anchor.current = active;
  }, [active]);
  useEffect(() => {
    if (active) reveal(rows.findIndex((row) => row.path === active));
    // Only when another file comes to the front, not on every change of the tree.
  }, [active]);

  useEffect(
    () =>
      onNewItem(({ kind, dir }) => {
        setExpanded(dir === '/' ? [] : [...parents(dir), dir], true);
        setDraft({ kind, dir });
      }),
    [],
  );
  useEffect(() => {
    if (draftIndex >= 0) reveal(draftIndex);
  }, [draftIndex, reveal]);

  /* ---------------------------------------------------------- Actions ----- */

  const toggle = (path: string): void => setExpanded([path], !expanded.has(path));

  const finishDraft = (name: string | null): void => {
    const current = draft;
    setDraft(null);
    scroller.current?.focus();
    if (!current || name === null) return;
    report(() => {
      if (current.kind === 'rename') select(rename(current.path, name));
      else if (current.kind === 'file') createFile(current.dir, name);
      else select(createFolder(current.dir, name));
    });
  };

  const paste = async (dir: string): Promise<void> => {
    if (!clipboard) return;
    const pasted = await place(clipboard.paths.filter((path) => fs.exists(path)), dir, !clipboard.cut);
    if (clipboard.cut) setClipboard(null);
    if (pasted.length > 0) setSelected(new Set(pasted));
  };

  const removeSelected = async (path: string | null): Promise<void> => {
    const index = indexOf(path);
    if (await remove(targets(path))) {
      const next = rows[index + 1] ?? rows[index - 1];
      if (next && fs.exists(next.path)) select(next.path);
      scroller.current?.focus();
    }
  };

  const onRowClick = (event: MouseEvent, row: Row): void => {
    const mode = event.shiftKey ? 'range' : event.ctrlKey || event.metaKey ? 'toggle' : 'only';
    select(row.path, mode);
    if (mode !== 'only') return;
    if (row.kind === 'dir') toggle(row.path);
    else openFile(row.path, { temporary: true, keepFocus: true });
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if ((event.target as HTMLElement).tagName === 'INPUT') return;
    const index = indexOf(cursor);
    const row = rows[index];
    const command = event.ctrlKey || event.metaKey;
    const go = (to: number): void => {
      const next = rows[Math.max(0, Math.min(rows.length - 1, to))];
      if (!next) return;
      select(next.path, event.shiftKey ? 'range' : 'only');
      reveal(rows.indexOf(next));
    };
    const page = Math.floor((scroller.current?.clientHeight ?? 0) / ROW) - 1;
    const actions: Record<string, () => void> = {
      ArrowDown: () => go(index + 1),
      ArrowUp: () => go(index < 0 ? 0 : index - 1),
      PageDown: () => go(index + page),
      PageUp: () => go(index - page),
      Home: () => go(0),
      End: () => go(rows.length - 1),
      ArrowRight: () => {
        if (row?.kind !== 'dir') return;
        if (expanded.has(row.path)) go(index + 1);
        else toggle(row.path);
      },
      ArrowLeft: () => {
        if (row?.kind === 'dir' && expanded.has(row.path)) toggle(row.path);
        else if (row && dirname(row.path) !== '/') go(indexOf(dirname(row.path)));
      },
      Enter: () => row && (row.kind === 'dir' ? toggle(row.path) : openFile(row.path)),
      ' ': () => row && (row.kind === 'dir' ? toggle(row.path) : openFile(row.path, { temporary: true, keepFocus: true })),
      F2: () => row && setDraft({ kind: 'rename', path: row.path }),
      Delete: () => void removeSelected(cursor),
      Backspace: () => event.metaKey && void removeSelected(cursor),
      Escape: () => setClipboard(null),
    };
    const shortcuts: Record<string, () => void> = {
      a: () => setSelected(new Set(rows.map((entry) => entry.path))),
      c: () => setClipboard({ paths: targets(cursor), cut: false }),
      x: () => setClipboard({ paths: targets(cursor), cut: true }),
      v: () => void paste(folderOf(cursor)),
    };
    const action = command ? shortcuts[event.key.toLowerCase()] : actions[event.key];
    if (action) {
      event.preventDefault();
      event.stopPropagation();
      return action();
    }
    if (!command && !event.altKey && event.key.length === 1) {
      const now = performance.now();
      typed.current = { text: (now - typed.current.at < 700 ? typed.current.text : '') + event.key.toLowerCase(), at: now };
      const start = typed.current.text.length > 1 ? index : index + 1;
      const order = [...rows.slice(start), ...rows.slice(0, start)];
      const match = order.find((entry) => entry.name.toLowerCase().startsWith(typed.current.text));
      if (match) go(rows.indexOf(match));
    }
  };

  /* ----------------------------------------------------- Drag and drop ---- */

  const expandTimer = useRef<{ path: string; timer: number } | null>(null);
  const stopWaiting = (): void => {
    window.clearTimeout(expandTimer.current?.timer);
    expandTimer.current = null;
  };
  const onDragStart = (event: DragEvent, row: Row): void => {
    const paths = selected.has(row.path) ? targets(row.path) : [row.path];
    if (!selected.has(row.path)) select(row.path);
    event.dataTransfer.setData(PATHS_TYPE, JSON.stringify(paths));
    event.dataTransfer.setData('text/plain', paths.map((path) => path.slice(1)).join('\n'));
    event.dataTransfer.effectAllowed = 'copyMove';
  };
  const onDragOver = (event: DragEvent, row: Row | null): void => {
    const internal = event.dataTransfer.types.includes(PATHS_TYPE);
    if (!internal && !hasFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = internal && !event.ctrlKey && !event.altKey ? 'move' : 'copy';
    const dir = row ? (row.kind === 'dir' ? row.path : dirname(row.path)) : '/';
    if (dir !== dropTarget) setDropTarget(dir);
    // Holding still over a closed folder opens it.
    if (row?.kind === 'dir' && !expanded.has(row.path)) {
      if (expandTimer.current?.path !== row.path) {
        stopWaiting();
        expandTimer.current = { path: row.path, timer: window.setTimeout(() => setExpanded([row.path], true), 650) };
      }
    } else {
      stopWaiting();
    }
  };
  const onDrop = (event: DragEvent): void => {
    const dir = dropTarget ?? '/';
    setDropTarget(null);
    stopWaiting();
    event.preventDefault();
    event.stopPropagation();
    const paths = event.dataTransfer.getData(PATHS_TYPE);
    if (paths) {
      void place(JSON.parse(paths) as string[], dir, event.ctrlKey || event.altKey).then((moved) => {
        if (moved.length > 0) setSelected(new Set(moved));
      });
    } else if (hasFiles(event.dataTransfer)) {
      void readDropped(event.dataTransfer).then((picked) => addPicked(dir, picked));
    }
  };

  /* ------------------------------------------------------ Context menu ---- */

  const menuItems = (path: string | null): MenuItem[] => {
    const dir = folderOf(path);
    const isFile = path !== null && fs.stat(path)?.kind === 'file';
    const many = targets(path).length > 1;
    const items: MenuItem[] = [];
    if (isFile && !many) {
      items.push(
        { label: 'Open', icon: 'file', onSelect: () => openFile(path) },
        { label: 'Open on the right', icon: 'split', onSelect: () => splitEditor(path) },
      );
      if (runnable(path)) items.push({ label: `Run ${basename(path)}`, icon: 'play', onSelect: () => void runProgram(path) });
      items.push('separator');
    }
    if (!many) {
      items.push(
        { label: 'New file', icon: 'file-plus', onSelect: () => startNew('file', dir) },
        { label: 'New folder', icon: 'folder-plus', onSelect: () => startNew('folder', dir) },
        { label: 'Import files', icon: 'upload', onSelect: () => void importFiles(dir) },
        'separator',
      );
    }
    if (path) {
      items.push(
        { label: 'Cut', icon: 'cut', keys: 'Ctrl+X', onSelect: () => setClipboard({ paths: targets(path), cut: true }) },
        { label: 'Copy', icon: 'copy', keys: 'Ctrl+C', onSelect: () => setClipboard({ paths: targets(path), cut: false }) },
      );
    }
    items.push({ label: 'Paste', icon: 'paste', keys: 'Ctrl+V', disabled: !clipboard, onSelect: () => void paste(dir) });
    if (path) {
      items.push({ label: 'Duplicate', onSelect: () => void duplicate(targets(path)) }, 'separator');
      if (!many) {
        items.push(
          { label: 'Rename', icon: 'pencil', keys: 'F2', onSelect: () => setDraft({ kind: 'rename', path }) },
          {
            label: 'Copy the path',
            onSelect: () =>
              void navigator.clipboard
                .writeText(path.slice(1))
                .then(() => toast({ title: 'Path copied', detail: path.slice(1) })),
          },
        );
      }
      items.push(
        { label: isFile && !many ? 'Download' : 'Download as ZIP', icon: 'download', onSelect: () => void download(targets(path)) },
        'separator',
        { label: 'Delete', icon: 'trash', keys: 'Delete', danger: true, onSelect: () => void removeSelected(path) },
      );
    }
    return items;
  };

  const openMenu = (event: MouseEvent, path: string | null): void => {
    event.preventDefault();
    event.stopPropagation();
    if (path && !selected.has(path)) select(path);
    menuFor.current = path;
    menu.openAt(event.clientX, event.clientY);
  };

  /* ------------------------------------------------------------ Render ---- */

  const cut = clipboard?.cut ? clipboard.paths : [];
  const shown = [];
  for (let position = list.start; position < list.end; position++) {
    if (position === draftIndex && draft && draft.kind !== 'rename') {
      shown.push(
        <NameField
          key="new"
          depth={draft.dir === '/' ? 0 : draft.dir.split('/').length - 1}
          kind={draft.kind === 'folder' ? 'dir' : 'file'}
          initial=""
          check={(name) => checkName(draft.dir, name)}
          onDone={finishDraft}
        />,
      );
      continue;
    }
    const row = rows[draftIndex >= 0 && position > draftIndex ? position - 1 : position];
    if (!row) continue;
    if (draft?.kind === 'rename' && draft.path === row.path) {
      shown.push(
        <NameField
          key={row.path}
          depth={row.depth}
          kind={row.kind}
          initial={row.name}
          check={(name) => checkName(dirname(row.path), name, row.name)}
          onDone={(name) => finishDraft(name === row.name ? null : name)}
        />,
      );
      continue;
    }
    const isOpen = row.kind === 'dir' ? expanded.has(row.path) : undefined;
    shown.push(
      <div
        key={row.path}
        id={rowId(row.path)}
        role="treeitem"
        aria-level={row.depth + 1}
        aria-expanded={isOpen}
        aria-selected={selected.has(row.path)}
        className={styles.row}
        style={{ '--depth': row.depth } as React.CSSProperties}
        data-cursor={cursor === row.path || undefined}
        data-active={active === row.path || undefined}
        data-cut={cut.some((path) => isWithin(row.path, path)) || undefined}
        data-problem={problems.get(row.path)}
        data-drop={(dropTarget !== null && dropTarget !== '/' && isWithin(row.path, dropTarget)) || undefined}
        draggable
        onClick={(event) => onRowClick(event, row)}
        onDoubleClick={() => row.kind === 'file' && openFile(row.path)}
        onContextMenu={(event) => openMenu(event, row.path)}
        onDragStart={(event) => onDragStart(event, row)}
        onDragOver={(event) => onDragOver(event, row)}
        onDrop={onDrop}
      >
        <span className={styles.twist}>{row.kind === 'dir' && <Icon name="chevron-right" size={13} />}</span>
        {row.kind === 'dir' ? <Icon name={isOpen ? 'folder-open' : 'folder'} size={17} /> : <FileIcon path={row.path} />}
        <span className="truncate">{row.name}</span>
        {dirty.has(row.path) && <span className={styles.unsaved} aria-label="Unsaved" />}
      </div>,
    );
  }

  return (
    <div className={styles.explorer}>
      <SideHeader title={meta.name}>
        <IconButton icon="file-plus" label="New file" keys="Alt+N" onClick={() => startNew('file', folderOf(cursor ?? activeFile()))} />
        <IconButton icon="folder-plus" label="New folder" keys="Alt+Shift+N" onClick={() => startNew('folder', folderOf(cursor ?? activeFile()))} />
        <IconButton icon="upload" label="Import files" onClick={() => void importFiles(folderOf(cursor))} />
        <IconButton icon="collapse-all" label="Close all folders" onClick={() => setExpanded([...expanded], false)} />
      </SideHeader>
      <div
        ref={scroller}
        role="tree"
        aria-label="Files"
        aria-multiselectable="true"
        aria-activedescendant={cursor ? rowId(cursor) : undefined}
        tabIndex={0}
        className={styles.tree}
        data-drop={dropTarget === '/' || undefined}
        onKeyDown={onKeyDown}
        onContextMenu={(event) => openMenu(event, null)}
        onClick={(event) => event.target === event.currentTarget && setSelected(new Set())}
        onDragOver={(event) => onDragOver(event, null)}
        onDragLeave={(event) => {
          if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
          setDropTarget(null);
          stopWaiting();
        }}
        onDrop={onDrop}
      >
        {count === 0 ? (
          <EmptyState
            title="No files yet"
            actions={
              <>
                <Button variant="primary" icon="file-plus" onClick={() => setDraft({ kind: 'file', dir: '/' })}>
                  New file
                </Button>
                <Button icon="upload" onClick={() => void importFiles('/')}>
                  Import files
                </Button>
              </>
            }
          >
            You can also drop files and folders here.
          </EmptyState>
        ) : (
          <div style={{ height: list.height }}>
            <div style={{ transform: `translateY(${list.offset}px)` }}>{shown}</div>
          </div>
        )}
      </div>
      {menu.state && (
        <Menu
          label="File actions"
          items={menuItems(menuFor.current)}
          anchor={menu.state.anchor}
          onClose={menu.close}
          minWidth={215}
        />
      )}
    </div>
  );
}

const rowId = (path: string): string => `file-${path}`;

function visibleRows(fs: ProjectFs, expanded: ReadonlySet<string>): Row[] {
  const rows: Row[] = [];
  const visit = (dir: string, depth: number): void => {
    for (const { path, name, kind } of fs.list(dir)) {
      rows.push({ path, name, kind, depth });
      if (kind === 'dir' && expanded.has(path)) visit(path, depth + 1);
    }
  };
  visit('/', 0);
  return rows;
}

interface NameFieldProps {
  depth: number;
  kind: FileKind;
  initial: string;
  check: (name: string) => string | null;
  /** Null when the user gave up. */
  onDone: (name: string | null) => void;
}

function NameField({ depth, kind, initial, check, onDone }: NameFieldProps) {
  const [name, setName] = useState(initial);
  const input = useRef<HTMLInputElement>(null);
  const over = useRef(false);
  const problem = name === '' || name === initial ? null : check(name);

  useEffect(() => {
    const element = input.current!;
    element.focus();
    const dot = initial.lastIndexOf('.');
    element.setSelectionRange(0, kind === 'file' && dot > 0 ? dot : initial.length);
  }, []);

  const finish = (accept: boolean): void => {
    if (over.current) return;
    if (accept && problem) return;
    over.current = true;
    onDone(accept && name.trim() !== '' ? name : null);
  };

  return (
    <div className={styles.row} style={{ '--depth': depth } as React.CSSProperties} data-editing="">
      <span className={styles.twist} />
      {kind === 'dir' ? <Icon name="folder" size={17} /> : <FileIcon path={`/${name || 'new'}`} />}
      <input
        ref={input}
        value={name}
        aria-label={initial ? `New name for ${initial}` : kind === 'dir' ? 'Name of the folder' : 'Name of the file'}
        aria-invalid={problem ? true : undefined}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Enter') finish(true);
          else if (event.key === 'Escape') finish(false);
        }}
        // Clicking elsewhere keeps a good name and drops a bad one.
        onBlur={() => finish(!problem)}
      />
      {problem && (
        <span className={styles.problem} role="alert">
          {problem}
        </span>
      )}
    </div>
  );
}
