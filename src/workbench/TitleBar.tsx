import { useRef, useState, type KeyboardEvent } from 'react';
import { getCommand, menuItems, runCommand, themeItems } from '../app/commands';
import { currentTarget, runnable, usePreview } from '../app/engine';
import { run, stop, useCanStop } from '../app/execute';
import { openProjectSettings, pickProject } from '../app/open';
import { changeProjectSettings, goHome, useFiles, useProject } from '../app/project';
import { findPages, findPrograms } from '../app/run-target';
import { useIsRunning } from '../app/runs';
import { Duck } from '../brand/Duck';
import { Glasses } from '../brand/Glasses';
import { IconButton } from '../ui/Button';
import { FileIcon } from '../ui/FileIcon';
import { Icon } from '../ui/Icon';
import { Menu, useMenu, type MenuItem } from '../ui/Menu';
import { tip } from '../ui/Tooltip';
import { basename } from '../vfs/paths';
import styles from './TitleBar.module.css';
import { togglePanel, togglePreview, toggleSide, useWorkspace } from './workspace';

const MENUS: Record<string, () => MenuItem[]> = {
  File: () =>
    menuItems([
      'file.new', 'folder.new', 'file.open', '-',
      'project.new', 'project.switch', 'project.folder', 'project.zip', 'project.github', '-',
      'file.import', 'folder.import', 'file.download', 'project.export', '-',
      'file.save', 'file.saveAll', 'file.close', 'file.reopen', '-',
      'project.recovery', 'project.settings', 'project.close',
    ]),
  Edit: () =>
    menuItems([
      'undo', 'redo', '-',
      'editor.action.clipboardCutAction', 'editor.action.clipboardCopyAction', 'editor.action.clipboardPasteAction', '-',
      'actions.find', 'editor.action.startFindReplaceAction', 'search.files', 'search.replace', '-',
      'editor.action.commentLine', 'editor.action.rename', 'editor.action.formatDocument', '-',
      'editor.action.addSelectionToNextFindMatch', 'editor.action.selectHighlights',
      'editor.action.insertCursorAbove', 'editor.action.insertCursorBelow',
    ]),
  View: () => [
    ...menuItems(['palette', '-', 'view.explorer', 'search.files', 'view.projects', 'view.runtimes', '-']),
    ...menuItems(['view.side', 'view.panel', 'view.preview', '-']),
    ...menuItems(['view.terminal', 'view.output', 'view.problems', 'view.results', '-']),
    ...menuItems(['view.split', 'view.wrap', 'view.minimap', '-']),
    { label: 'Theme', items: themeItems() },
    ...menuItems(['view.larger', 'view.smaller', 'view.reset']),
  ],
  Run: () =>
    menuItems([
      'run.start', 'run.stop', 'run.selection', '-',
      'run.refresh', 'view.preview', '-',
      'run.breakpoint', 'run.clear',
    ]),
  Help: () => menuItems(['palette', 'help.shortcuts', '-', 'help.privacy', 'help.source', '-', 'settings']),
};
const NAMES = Object.keys(MENUS);

export function TitleBar() {
  return (
    <header className={styles.bar}>
      <button type="button" className={styles.home} onClick={goHome} aria-label="Start page" {...tip('Start page')}>
        <Duck size={29} />
      </button>
      <MenuBar />
      <Center />
      <LayoutButtons />
    </header>
  );
}

function MenuBar() {
  const [open, setOpen] = useState<{ index: number; anchor: DOMRect } | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const button = (index: number): HTMLElement => bar.current!.children[index] as HTMLElement;
  const show = (index: number): void => setOpen({ index, anchor: button(index).getBoundingClientRect() });

  const onKeyDown = (event: KeyboardEvent, index: number): void => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (step) button((index + step + NAMES.length) % NAMES.length).focus();
    else if (event.key === 'ArrowDown') show(index);
    else return;
    event.preventDefault();
  };

  return (
    <div ref={bar} className={styles.menus} role="menubar" aria-label="Main menu">
      {NAMES.map((name, index) => (
        <button
          key={name}
          type="button"
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={open?.index === index}
          tabIndex={index === 0 ? 0 : -1}
          onClick={() => (open?.index === index ? setOpen(null) : show(index))}
          onPointerEnter={() => open && open.index !== index && show(index)}
          onKeyDown={(event) => onKeyDown(event, index)}
        >
          {name}
        </button>
      ))}
      {open && (
        <Menu
          key={open.index}
          label={NAMES[open.index]!}
          items={MENUS[NAMES[open.index]!]!()}
          anchor={open.anchor}
          opener={bar.current}
          minWidth={250}
          onClose={() => setOpen(null)}
          onSideways={(direction) => show((open.index + direction + NAMES.length) % NAMES.length)}
        />
      )}
    </div>
  );
}

function Center() {
  const { meta } = useProject();
  const running = useIsRunning();
  const canStop = useCanStop();
  const menu = useMenu();
  // Both decide what Run does: the open file and the files there are.
  const fs = useFiles();
  useWorkspace((state) => state.layout);
  const target = currentTarget();
  const { runTarget } = meta.settings;

  const targets = (): MenuItem[] => {
    const pages = findPages(fs).slice(0, 12);
    const programs = findPrograms(fs, runnable).slice(0, 16);
    const choose = (type: 'file' | 'preview', path: string): MenuItem => ({
      label: path.slice(1),
      art: <FileIcon path={path} />,
      hint: type === 'preview' ? 'Page' : runnable(path)?.name,
      checked: runTarget.type === type && runTarget.path === path,
      onSelect: () => void changeProjectSettings({ runTarget: { type, path } }),
    });
    return [
      {
        label: 'Whatever file is open',
        checked: runTarget.type === 'auto',
        onSelect: () => void changeProjectSettings({ runTarget: { type: 'auto' } }),
      },
      ...(pages.length + programs.length > 0 ? (['separator'] as const) : []),
      ...pages.map((path) => choose('preview', path)),
      ...programs.map((path) => choose('file', path)),
      'separator',
      { label: 'Project settings', icon: 'settings', onSelect: () => void openProjectSettings() },
    ];
  };

  return (
    <div className={styles.center}>
      <button type="button" className={styles.project} onClick={() => pickProject()} {...tip('Switch project', 'Ctrl+O')}>
        <span className="truncate">{meta.name}</span>
      </button>
      <Glasses
        running={running}
        canStop={canStop}
        target={target.kind === 'none' ? null : basename(target.path)}
        onRun={() => void run()}
        onStop={() => void stop()}
      />
      <button
        type="button"
        className={styles.target}
        aria-haspopup="menu"
        aria-expanded={menu.isOpen}
        aria-label={`What Run starts: ${target.kind === 'none' ? 'nothing' : basename(target.path)}`}
        onClick={(event) => menu.toggleFrom(event.currentTarget)}
        {...tip('What Run starts')}
      >
        {target.kind === 'none' ? (
          <span className="truncate">Nothing to run</span>
        ) : (
          <>
            <FileIcon path={target.path} />
            <span className="truncate">{basename(target.path)}</span>
          </>
        )}
        <Icon name="chevron-down" size={14} />
      </button>
      {menu.state && (
        <Menu
          label="What Run starts"
          items={targets()}
          anchor={menu.state.anchor}
          opener={menu.state.opener}
          minWidth={270}
          onClose={menu.close}
        />
      )}
    </div>
  );
}

function LayoutButtons() {
  const side = useWorkspace((state) => state.side.open);
  const panel = useWorkspace((state) => state.panel.open);
  const preview = useWorkspace((state) => state.preview.open);
  const page = usePreview((state) => state.page);
  return (
    <div className={styles.buttons}>
      <IconButton icon="search" label="Find a file" keys="Ctrl+P" onClick={() => runCommand('file.open')} />
      <span className={styles.divider} />
      <IconButton icon="sidebar-left" label="Side bar" keys="Ctrl+B" active={side} onClick={() => toggleSide()} />
      <IconButton icon="panel-bottom" label="Bottom panel" keys="Ctrl+J" active={panel} onClick={() => togglePanel()} />
      <IconButton
        icon="panel-right"
        label="Preview"
        keys="Ctrl+Shift+B"
        active={preview}
        onClick={() => (page || preview ? togglePreview() : getCommand('view.preview').run())}
      />
    </div>
  );
}
