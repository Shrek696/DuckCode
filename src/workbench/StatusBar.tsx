import type { ReactNode } from 'react';
import { create } from 'zustand';
import { activeEditor } from '../app/editor-service';
import { openPalette, openProjectSettings, pickLanguage } from '../app/open';
import { countProblems, useProblemList } from '../app/problems';
import { useProject, useProjectStore } from '../app/project';
import { describeRun, moodOf, useLatestRun } from '../app/runs';
import { formatBytes } from '../app/text';
import { Wing } from '../brand/Wing';
import { Icon } from '../ui/Icon';
import { Menu, useMenu } from '../ui/Menu';
import { tip } from '../ui/Tooltip';
import styles from './StatusBar.module.css';
import { togglePanel, useWorkspace } from './workspace';

export interface EditorStatus {
  path: string;
  line: number;
  column: number;
  /** Selected characters. */
  selected: number;
  cursors: number;
  language: string;
  tabSize: number;
  insertSpaces: boolean;
  lineEnding: 'LF' | 'CRLF';
}

/** Filled by the editor that has the focus. */
export const useEditorStatus = create<{ status: EditorStatus | null }>(() => ({ status: null }));

export function StatusBar() {
  return (
    <footer className={styles.bar} aria-label="Status">
      <RunState />
      <Problems />
      <span className={styles.space} />
      <EditorState />
      <Network />
      <SaveState />
    </footer>
  );
}

function Item({ children, label, onClick }: { children: ReactNode; label: string; onClick?: (element: HTMLElement) => void }) {
  if (!onClick) {
    return (
      <span className={styles.item} {...tip(label, undefined, 'top')}>
        {children}
      </span>
    );
  }
  return (
    <button type="button" className={styles.item} onClick={(event) => onClick(event.currentTarget)} {...tip(label, undefined, 'top')}>
      {children}
    </button>
  );
}

function RunState() {
  const run = useLatestRun();
  const mood = moodOf(run);
  const progress = run?.progress;
  const text = !run
    ? 'Ready'
    : progress
      ? `${describeRun(run)}, ${formatBytes(progress.loaded)}${progress.total ? ` of ${formatBytes(progress.total)}` : ''}`
      : describeRun(run);
  return (
    <button
      type="button"
      className={styles.run}
      data-mood={mood}
      onClick={() => togglePanel('output')}
      {...tip(run ? run.command : 'Output of your programs', undefined, 'top')}
    >
      <Wing mood={mood} />
      <span role="status">{text}</span>
    </button>
  );
}

function Problems() {
  const { errors, warnings } = countProblems(useProblemList());
  const none = errors + warnings === 0;
  return (
    <Item label={none ? 'No problems found' : `${errors} errors, ${warnings} warnings`} onClick={() => togglePanel('problems')}>
      {none ? (
        <>
          <Icon name="check" size={14} /> No problems
        </>
      ) : (
        <>
          <span className={styles.errors} data-some={errors > 0 || undefined}>
            <Icon name="error" size={14} /> {errors}
          </span>
          <span className={styles.warnings} data-some={warnings > 0 || undefined}>
            <Icon name="warning" size={14} /> {warnings}
          </span>
        </>
      )}
    </Item>
  );
}

function EditorState() {
  const status = useEditorStatus((state) => state.status);
  const hasFile = useWorkspace((state) => state.layout.groups.some((group) => group.active));
  const menu = useMenu();
  if (!status || !hasFile) return null;
  const setIndent = (insertSpaces: boolean, tabSize: number) => () =>
    activeEditor()?.getModel()?.updateOptions({ insertSpaces, tabSize, indentSize: tabSize });
  const convert = (id: string) => () => void activeEditor()?.getAction(id)?.run();
  return (
    <>
      <Item label="Go to line" onClick={() => void openPalette(':')}>
        Line {status.line}, column {status.column}
        {status.cursors > 1 ? ` (${status.cursors} cursors)` : status.selected > 0 ? ` (${status.selected} selected)` : ''}
      </Item>
      <Item label="Indentation" onClick={menu.toggleFrom}>
        {status.insertSpaces ? `${status.tabSize} spaces` : `Tabs, ${status.tabSize} wide`}
      </Item>
      <Item label="Line endings and encoding. DuckCode always saves UTF-8.">
        {status.lineEnding === 'LF' ? 'UTF-8' : 'UTF-8, CRLF'}
      </Item>
      <Item label="Show the file as another language" onClick={() => void pickLanguage()}>
        {status.language}
      </Item>
      {menu.state && (
        <Menu
          label="Indentation"
          anchor={menu.state.anchor}
          opener={menu.state.opener}
          onClose={menu.close}
          items={[
            ...[2, 4, 8].map((size) => ({
              label: `${size} spaces`,
              checked: status.insertSpaces && status.tabSize === size,
              onSelect: setIndent(true, size),
            })),
            { label: 'Tabs', checked: !status.insertSpaces, onSelect: setIndent(false, status.tabSize) },
            'separator',
            { label: 'Change indentation to spaces', onSelect: convert('editor.action.indentationToSpaces') },
            { label: 'Change indentation to tabs', onSelect: convert('editor.action.indentationToTabs') },
          ]}
        />
      )}
    </>
  );
}

function Network() {
  const { meta } = useProject();
  const { network } = meta.settings;
  return (
    <Item
      label={network ? 'This project’s code can reach the internet' : 'This project’s code can’t reach the internet'}
      onClick={() => void openProjectSettings()}
    >
      <span className={styles.network} data-on={network || undefined}>
        <Icon name={network ? 'globe' : 'globe-off'} size={14} />
        {network ? 'Network on' : 'Network off'}
      </span>
    </Item>
  );
}

function SaveState() {
  const saving = useProjectStore((state) => state.saving);
  const unsaved = useWorkspace((state) => state.dirty.size);
  const [text, label] =
    saving.state === 'failed'
      ? ['Not stored', saving.problem ?? 'The browser refused to store the changes']
      : unsaved > 0
        ? [unsaved === 1 ? '1 unsaved file' : `${unsaved} unsaved files`, 'Your edits are not saved yet']
        : saving.state === 'saving'
          ? ['Saving', 'Writing to this browser’s storage']
          : ['Saved', 'Everything is stored in this browser'];
  return (
    <span className={styles.save} data-state={saving.state === 'failed' ? 'failed' : unsaved > 0 ? 'unsaved' : 'saved'} {...tip(label, undefined, 'top')}>
      {text}
    </span>
  );
}
