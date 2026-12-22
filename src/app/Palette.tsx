import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { THEMES, type ThemeId } from '../design/themes';
import { LANGUAGES } from '../editor/languages';
import { fuzzyFilter } from '../search/fuzzy';
import { updateSettings, useSettings } from '../settings/settings';
import { FileIcon, badgeForType, LanguageBadge } from '../ui/FileIcon';
import { Icon } from '../ui/Icon';
import { Keys } from '../ui/Keys';
import { basename, dirname } from '../vfs/paths';
import { listProjects } from '../vfs/projects';
import { activeFile, openFile, useWorkspace } from '../workbench/workspace';
import { COMMANDS } from './commands';
import { showDialog } from './dialogs';
import { activeEditor, getEditor } from './editor-service';
import { openNewProject } from './open';
import styles from './Palette.module.css';
import { goToProject, useProjectStore } from './project';
import { formatAge, plural } from './text';

interface Item {
  id: string;
  /** What is searched and shown. */
  label: string;
  detail?: string;
  art?: ReactNode;
  keys?: string;
  current?: boolean;
  run(): void;
  /** While the item is highlighted, for example to try a theme. */
  preview?(): void;
}

interface Source {
  placeholder: string;
  items: Item[];
  /** Says what to do when nothing matches. */
  empty: string;
}

const MAX_ITEMS = 100;

export function open(prefix: string): void {
  // Without a project there are no files, but there are commands.
  const start = prefix === '' && useProjectStore.getState().status !== 'open' ? '>' : prefix;
  void showDialog((close) => <QuickOpen initial={start} close={close} />);
}

export function pickTheme(): void {
  const before = useSettings.getState().theme;
  const show = (theme: ThemeId): void => useSettings.setState({ theme });
  const items = THEMES.map(
    (theme): Item => ({
      id: theme.id,
      label: theme.name,
      detail: theme.description,
      art: <ThemeDot id={theme.id} />,
      current: theme.id === before,
      preview: () => show(theme.id),
      run: () => updateSettings({ theme: theme.id }),
    }),
  );
  void showDialog<boolean>((close) => (
    <Picker source={{ placeholder: 'Choose a theme', items, empty: 'There is no theme like that.' }} close={close} />
  )).then((chosen) => {
    if (!chosen) show(before);
  });
}

export async function pickProject(): Promise<void> {
  const current = useProjectStore.getState().meta?.id;
  const projects = await listProjects();
  const items = projects.map((project): Item => {
    const badge = project.mainType ? badgeForType(project.mainType) : null;
    return {
      id: project.id,
      label: project.name,
      detail: `${plural(project.fileCount, 'file')}, ${formatAge(project.updatedAt)}`,
      art: badge ? <LanguageBadge {...badge} size={20} /> : <Icon name="folder" />,
      current: project.id === current,
      run: () => goToProject(project.id),
    };
  });
  items.push({ id: 'new', label: 'New project', art: <Icon name="plus" />, run: () => void openNewProject() });
  void showDialog<boolean>((close) => (
    <Picker source={{ placeholder: 'Switch to a project', items, empty: 'There is no project like that.' }} close={close} />
  ));
}

export function pickLanguage(): void {
  const path = activeFile();
  const current = activeEditor()?.getModel()?.getLanguageId();
  if (!path) return;
  const items = LANGUAGES.map((language): Item => {
    const badge = language.extensions[0] ? badgeForType(language.extensions[0]) : null;
    return {
      id: language.id,
      label: language.name,
      detail: language.extensions.slice(0, 4).join(' '),
      art: badge ? <LanguageBadge {...badge} size={19} /> : <Icon name="file" />,
      current: language.id === current,
      run: () => void getEditor().then(({ documents }) => documents.setLanguage(path, language.id)),
    };
  });
  void showDialog<boolean>((close) => (
    <Picker
      source={{ placeholder: `Show ${basename(path)} as`, items, empty: 'There is no language like that.' }}
      close={close}
    />
  ));
}

/* --------------------------------------------- Files, commands, lines ----- */

function QuickOpen({ initial, close }: { initial: string; close: () => void }) {
  const [text, setText] = useState(initial);
  const files = useMemo(fileItems, []);
  const commands = useMemo(commandItems, []);

  const mode = text.startsWith('>') ? 'commands' : text.startsWith(':') ? 'line' : 'files';
  // "app.ts:42" opens the file at that line.
  const [, name, line] = /^(.*?):(\d+)$/.exec(text) ?? [null, text, undefined];
  const source: Source =
    mode === 'commands'
      ? { placeholder: '', items: commands, empty: 'There is no command like that.' }
      : mode === 'line'
        ? lineSource(text.slice(1))
        : {
            placeholder: 'Find a file by name. Type > for commands or : for a line',
            items: line ? files.map((item) => ({ ...item, run: () => openFile(item.id, { location: { line: Number(line) } }) })) : files,
            empty: 'There is no file like that in this project.',
          };
  const query = mode === 'commands' ? text.slice(1) : mode === 'line' ? '' : (name ?? '');
  return <List source={source} text={text} query={query} onText={setText} close={close} />;
}

function fileItems(): Item[] {
  const { fs } = useProjectStore.getState();
  if (!fs) return [];
  const { layout } = useWorkspace.getState();
  const recent = layout.groups.flatMap((group) => group.recent);
  const active = activeFile();
  // The file used before this one is the most likely target.
  const rank = new Map([...new Set(recent)].filter((path) => path !== active).map((path, index) => [path, index]));
  return fs
    .walk()
    .filter((stat) => stat.kind === 'file' && !/\/(node_modules|\.git)\//.test(stat.path))
    .sort((a, b) => (rank.get(a.path) ?? 1e6) - (rank.get(b.path) ?? 1e6))
    .map(
      (stat): Item => ({
        id: stat.path,
        label: stat.path.slice(1),
        art: <FileIcon path={stat.path} size={19} />,
        run: () => openFile(stat.path),
      }),
    );
}

function commandItems(): Item[] {
  return COMMANDS.filter((command) => command.enabled?.() !== false && command.id !== 'palette').map(
    (command): Item => ({
      id: command.id,
      label: command.title,
      detail: command.group,
      keys: command.keys?.[0],
      run: command.run,
    }),
  );
}

function lineSource(text: string): Source {
  const editor = activeEditor();
  const count = editor?.getModel()?.getLineCount() ?? 0;
  const line = Math.min(Number.parseInt(text, 10), count);
  const path = activeFile();
  const placeholder = '';
  if (!path || !(line > 0)) return { placeholder, items: [], empty: `Type a line number from 1 to ${count}.` };
  return {
    placeholder,
    items: [
      {
        id: 'line',
        label: `Go to line ${line}`,
        art: <Icon name="chevron-right" />,
        run: () => openFile(path, { location: { line } }),
      },
    ],
    empty: '',
  };
}

function Picker({ source, close }: { source: Source; close: (chosen?: boolean) => void }) {
  const [text, setText] = useState('');
  return <List source={source} text={text} query={text} onText={setText} close={close} />;
}

/* ---------------------------------------------------------- The list ------ */

interface ListProps {
  source: Source;
  text: string;
  query: string;
  onText(text: string): void;
  close(chosen?: boolean): void;
}

function List({ source, text, query, onText, close }: ListProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [active, setActive] = useState(() => Math.max(0, source.items.findIndex((item) => item.current)));
  const matches = useMemo(() => fuzzyFilter(query, source.items, (item) => item.label, MAX_ITEMS), [query, source.items]);
  const index = Math.min(active, matches.length - 1);
  const previous = useRef(query);

  useEffect(() => {
    const element = dialog.current;
    const before = document.activeElement;
    element?.showModal();
    return () => {
      element?.close();
      // A chosen action may have put the focus somewhere else on purpose.
      if (document.activeElement === document.body && before instanceof HTMLElement) before.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    if (previous.current === query) return;
    previous.current = query;
    setActive(0);
  }, [query]);

  useEffect(() => {
    matches[index]?.item.preview?.();
    list.current?.children[index]?.scrollIntoView({ block: 'nearest' });
  }, [index, matches]);

  const choose = (item: Item | undefined): void => {
    if (!item) return;
    close(true);
    // After the dialog is gone, so that focus lands where the action puts it.
    requestAnimationFrame(() => item.run());
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[event.key];
    if (step !== undefined && matches.length > 0) {
      event.preventDefault();
      const next = index + step;
      setActive(Math.abs(step) === 1 ? (next + matches.length) % matches.length : Math.max(0, Math.min(matches.length - 1, next)));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(matches[index]?.item);
    }
  };

  return (
    <dialog
      ref={dialog}
      className={styles.palette}
      aria-label={source.placeholder || 'Commands'}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onPointerDown={(event) => event.target === dialog.current && close()}
    >
      <div className={styles.field}>
        <Icon name="search" size={19} />
        <input
          autoFocus
          value={text}
          onChange={(event) => onText(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={source.placeholder}
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={index >= 0 ? `palette-${index}` : undefined}
          aria-autocomplete="list"
          autoComplete="off"
          spellCheck={false}
        />
      </div>
      <ul ref={list} id="palette-list" role="listbox" aria-label="Matches" className={styles.list}>
        {matches.map(({ item, match }, position) => (
          <li
            key={item.id}
            id={`palette-${position}`}
            role="option"
            aria-selected={position === index}
            onPointerMove={() => position !== index && setActive(position)}
            onClick={() => choose(item)}
          >
            {item.art && <span className={styles.art}>{item.art}</span>}
            <Label text={item.label} positions={match.positions} isPath={item.id.startsWith('/')} />
            {item.detail && <span className={styles.detail}>{item.detail}</span>}
            {item.current && <Icon name="check" size={16} />}
            {item.keys && <Keys combo={item.keys} />}
          </li>
        ))}
      </ul>
      {matches.length === 0 && <p className={styles.empty}>{source.empty}</p>}
    </dialog>
  );
}

/** The matched letters stand out. Paths show the file name first and the folder after it. */
function Label({ text, positions, isPath }: { text: string; positions: number[]; isPath: boolean }) {
  const hits = new Set(positions);
  const mark = (part: string, offset: number): ReactNode[] => {
    const pieces: ReactNode[] = [];
    for (let at = 0; at < part.length; ) {
      const hit = hits.has(offset + at);
      let end = at + 1;
      while (end < part.length && hits.has(offset + end) === hit) end++;
      const piece = part.slice(at, end);
      pieces.push(hit ? <mark key={at}>{piece}</mark> : piece);
      at = end;
    }
    return pieces;
  };
  if (!isPath) return <span className={styles.label}>{mark(text, 0)}</span>;
  const start = text.lastIndexOf('/') + 1;
  const folder = dirname(`/${text}`).slice(1);
  return (
    <span className={styles.label}>
      {mark(text.slice(start), start)}
      {folder && <small>{mark(folder, 0)}</small>}
    </span>
  );
}

function ThemeDot({ id }: { id: ThemeId }) {
  const { ui } = THEMES.find((theme) => theme.id === id)!;
  return (
    <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
      <path d="M1.5 3.5A1 1 0 0 1 2.5 2.5h15a1 1 0 0 1 1 1V9a8.5 8.5 0 0 1-17 0V3.5Z" fill={ui.editor} stroke={ui.lineStrong} />
      <path d="M10 2.5h7.5a1 1 0 0 1 1 1V9a8.5 8.5 0 0 1-8.5 8.5V2.5Z" fill={ui.accent} />
    </svg>
  );
}
