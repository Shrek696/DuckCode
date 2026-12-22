import { useEffect, useState, type ReactNode } from 'react';
import { exportStored } from '../app/create';
import { confirm, showDialog } from '../app/dialogs';
import { openPrivacy } from '../app/open';
import { formatBytes, plural } from '../app/text';
import { THEMES, type Theme } from '../design/themes';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Segmented, Select, Stepper, Switch } from '../ui/fields';
import { Icon, type IconName } from '../ui/Icon';
import { Setting } from '../ui/Setting';
import {
  BIN_DAYS,
  eraseEverything,
  listDeletedProjects,
  listProjects,
  requestPersistence,
  storageInfo,
  type StorageInfo,
} from '../vfs/projects';
import { CODE_FONTS, resetSettings, updateSettings, useSettings, type Settings } from './settings';
import styles from './SettingsDialog.module.css';

const SECTIONS = {
  appearance: { label: 'Appearance', icon: 'palette' },
  editor: { label: 'Editor', icon: 'type' },
  running: { label: 'Terminal and preview', icon: 'terminal' },
  data: { label: 'Your data', icon: 'database' },
} as const satisfies Record<string, { label: string; icon: IconName }>;
type Section = keyof typeof SECTIONS;

export function open(section?: string): void {
  const start = section && section in SECTIONS ? (section as Section) : 'appearance';
  void showDialog((close) => <SettingsDialog initial={start} close={close} />);
}

function SettingsDialog({ initial, close }: { initial: Section; close: () => void }) {
  const [section, setSection] = useState<Section>(initial);
  const reset = async (): Promise<void> => {
    const answer = await confirm({
      title: 'Reset all settings?',
      description: 'Every setting goes back to how it was at the start. Your projects are not affected.',
      confirm: 'Reset settings',
    });
    if (answer === 'confirm') resetSettings();
  };

  return (
    <Dialog title="Settings" width={860} height={640} onClose={close} flush>
      <div className={styles.layout}>
        <nav aria-label="Settings sections">
          {(Object.keys(SECTIONS) as Section[]).map((id) => (
            <button key={id} type="button" aria-current={id === section ? 'page' : undefined} onClick={() => setSection(id)}>
              <Icon name={SECTIONS[id].icon} />
              {SECTIONS[id].label}
            </button>
          ))}
          <button type="button" className={styles.reset} onClick={reset}>
            Reset settings
          </button>
        </nav>
        <div className={styles.page} key={section}>
          {section === 'appearance' && <Appearance />}
          {section === 'editor' && <EditorSection />}
          {section === 'running' && <Running />}
          {section === 'data' && <Data close={close} />}
        </div>
      </div>
    </Dialog>
  );
}

function Toggle({ name, title, children }: { name: BooleanSetting; title: string; children?: ReactNode }) {
  const checked = useSettings((settings) => settings[name]);
  return (
    <Setting title={title} description={children}>
      <Switch label={title} checked={checked} onChange={(value) => updateSettings({ [name]: value })} />
    </Setting>
  );
}
type BooleanSetting = { [Key in keyof Settings]: Settings[Key] extends boolean ? Key : never }[keyof Settings];

function Appearance() {
  const theme = useSettings((settings) => settings.theme);
  const motion = useSettings((settings) => settings.motion);
  return (
    <>
      <fieldset className={styles.themes}>
        <legend>Theme</legend>
        {THEMES.map((entry) => (
          <label key={entry.id}>
            <input
              type="radio"
              name="theme"
              checked={entry.id === theme}
              onChange={() => updateSettings({ theme: entry.id })}
            />
            <ThemePreview theme={entry} />
            <strong>{entry.name}</strong>
            <small>{entry.description}</small>
          </label>
        ))}
      </fieldset>
      <Setting title="Motion" description="Turns off the ripples, the paddling wing and sliding panels.">
        <Segmented
          label="Motion"
          value={motion}
          options={[
            { value: 'system', label: 'Like my system' },
            { value: 'full', label: 'On' },
            { value: 'reduced', label: 'Off' },
          ]}
          onChange={(value) => updateSettings({ motion: value })}
        />
      </Setting>
    </>
  );
}

function EditorSection() {
  const settings = useSettings();
  return (
    <>
      <pre
        className={styles.sample}
        style={{
          fontSize: settings.fontSize,
          lineHeight: settings.lineHeight,
          fontVariantLigatures: settings.ligatures ? 'normal' : 'none',
        }}
        aria-label="Sample"
      >
        <span style={{ color: 'var(--accent-text)' }}>const</span> ducks = pond.filter((duck) =&gt; duck.age !== 0 &amp;&amp;
        duck.floats);
        {'\n'}
        <span style={{ color: 'var(--text-3)' }}>// 0Oo 1lI {'{}'} [] =&gt; &gt;= === </span>
      </pre>
      <Setting title="Font">
        <Select
          label="Font"
          width={210}
          value={settings.fontFamily}
          options={CODE_FONTS.map((font) => ({ value: font.id, label: font.name }))}
          onChange={(fontFamily) => updateSettings({ fontFamily })}
        />
      </Setting>
      <Setting title="Font size">
        <Stepper label="Font size" value={settings.fontSize} min={8} max={32} onChange={(fontSize) => updateSettings({ fontSize })} />
      </Setting>
      <Setting title="Line height">
        <Stepper
          label="Line height"
          value={settings.lineHeight}
          min={1.2}
          max={2.4}
          step={0.1}
          format={(value) => value.toFixed(1)}
          onChange={(lineHeight) => updateSettings({ lineHeight })}
        />
      </Setting>
      <Toggle name="ligatures" title="Ligatures">
        Joins pairs such as =&gt; and !== into one sign, if the font has them.
      </Toggle>
      <Setting title="Tab size" description="Files that already use another indentation keep it.">
        <Stepper label="Tab size" value={settings.tabSize} min={1} max={8} onChange={(tabSize) => updateSettings({ tabSize })} />
      </Setting>
      <Toggle name="insertSpaces" title="Indent with spaces" />
      <Toggle name="autoSave" title="Save automatically">
        Writes your edits a moment after you stop typing.
      </Toggle>
      <Toggle name="formatOnSave" title="Format when saving">
        Tidies the file when you press Ctrl+S.
      </Toggle>
      <Toggle name="wordWrap" title="Wrap long lines" />
      <Toggle name="minimap" title="Minimap">
        A small picture of the whole file along the right edge.
      </Toggle>
      <Toggle name="stickyScroll" title="Keep the surrounding lines in view">
        Shows the function or class you are in at the top.
      </Toggle>
      <Setting title="Line numbers">
        <Segmented
          label="Line numbers"
          value={settings.lineNumbers}
          options={[
            { value: 'on', label: 'On' },
            { value: 'relative', label: 'Relative' },
            { value: 'off', label: 'Off' },
          ]}
          onChange={(lineNumbers) => updateSettings({ lineNumbers })}
        />
      </Setting>
      <Toggle name="showWhitespace" title="Show spaces and tabs" />
      <Toggle name="confirmDelete" title="Ask before deleting files">
        Deleted files go to the bin either way.
      </Toggle>
    </>
  );
}

function Running() {
  const settings = useSettings();
  return (
    <>
      <Setting title="Terminal font size">
        <Stepper
          label="Terminal font size"
          value={settings.terminalFontSize}
          min={8}
          max={28}
          onChange={(terminalFontSize) => updateSettings({ terminalFontSize })}
        />
      </Setting>
      <Toggle name="terminalCursorBlink" title="Blinking cursor in the terminal" />
      <Setting title="Stop programs after" description="A safety net for programs that never end. The time to download a language doesn’t count.">
        <Select
          label="Stop programs after"
          width={170}
          value={String(settings.runLimitMinutes)}
          options={[
            { value: '1', label: '1 minute' },
            { value: '5', label: '5 minutes' },
            { value: '15', label: '15 minutes' },
            { value: '60', label: '1 hour' },
            { value: '0', label: 'Never' },
          ]}
          onChange={(value) => updateSettings({ runLimitMinutes: Number(value) })}
        />
      </Setting>
      <Toggle name="previewAutoRefresh" title="Refresh the preview while I type">
        Reloads the page a moment after a file was saved.
      </Toggle>
      <Toggle name="previewLoopGuard" title="Interrupt endless loops in the preview">
        Ends a loop that blocks the page for several seconds, instead of letting it freeze.
      </Toggle>
    </>
  );
}

function Data({ close }: { close: () => void }) {
  const [info, setInfo] = useState<StorageInfo | null>(null);
  const [count, setCount] = useState({ projects: 0, deleted: 0 });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void storageInfo().then(setInfo);
    void Promise.all([listProjects(), listDeletedProjects()]).then(([projects, deleted]) =>
      setCount({ projects: projects.length, deleted: deleted.length }),
    );
  }, []);

  const exportAll = async (): Promise<void> => {
    setBusy(true);
    for (const project of await listProjects()) await exportStored(project);
    setBusy(false);
  };
  const erase = async (): Promise<void> => {
    const answer = await confirm({
      title: 'Erase everything DuckCode has stored?',
      description: `${plural(count.projects, 'project')}, all deleted files, all backups and your settings are erased from this browser. This can’t be undone.`,
      confirm: 'Erase everything',
      danger: true,
    });
    if (answer !== 'confirm') return;
    location.hash = '#/';
    await eraseEverything();
    localStorage.clear();
    location.reload();
  };

  const used = info?.used ?? null;
  const quota = info?.quota ?? null;
  return (
    <>
      <p className={styles.intro}>
        Everything you make stays in this browser, on this computer.{' '}
        <button
          type="button"
          onClick={() => {
            close();
            void openPrivacy();
          }}
        >
          Privacy and your data
        </button>
      </p>
      <Setting
        title="Storage"
        description={
          used !== null && quota !== null
            ? `DuckCode uses ${formatBytes(used)}, language downloads included. This browser allows about ${formatBytes(quota)}.`
            : 'This browser doesn’t say how much space is used.'
        }
      >
        <span className={styles.value}>{plural(count.projects, 'project')}</span>
      </Setting>
      <Setting
        title="Protection from automatic clean-up"
        description={
          info?.persistent
            ? 'The browser has agreed to keep DuckCode’s data, even when the disk is nearly full.'
            : 'The browser may clear DuckCode’s data when the disk is nearly full. Export projects you can’t afford to lose.'
        }
      >
        {info?.persistent ? (
          <span className={styles.value}>On</span>
        ) : (
          <Button size="sm" onClick={() => requestPersistence().then(() => storageInfo().then(setInfo))}>
            Ask for it
          </Button>
        )}
      </Setting>
      <Setting title="Export all projects" description="Saves one ZIP file for each project.">
        <Button size="sm" icon="archive" busy={busy} disabled={count.projects === 0} onClick={exportAll}>
          Export all
        </Button>
      </Setting>
      <Setting
        title="Erase everything"
        description={`Deleted projects are erased by themselves after ${BIN_DAYS} days.${count.deleted > 0 ? ` ${plural(count.deleted, 'project')} in the bin now.` : ''}`}
      >
        <Button size="sm" variant="danger" onClick={erase}>
          Erase everything
        </Button>
      </Setting>
    </>
  );
}

/** A tiny DuckCode in the colours of a theme. */
function ThemePreview({ theme: { ui, syntax } }: { theme: Theme }) {
  const code: [number, number, string][][] = [
    [[0, 22, syntax.keyword], [25, 30, syntax.function], [57, 10, syntax.operator]],
    [[8, 26, syntax.variable], [37, 6, syntax.operator], [46, 34, syntax.string]],
    [[8, 14, syntax.keyword], [25, 20, syntax.type], [48, 12, syntax.number]],
    [[8, 52, syntax.comment]],
    [[0, 6, syntax.operator]],
  ];
  return (
    <svg viewBox="0 0 180 112" aria-hidden="true">
      <rect width="180" height="112" fill={ui.frame} />
      <path d="M78 0h11v3a5.5 5.5 0 0 1-11 0Z" fill={ui.accent} transform="translate(0 3)" />
      <path d="M91 0h11v3a5.5 5.5 0 0 1-11 0Z" fill={ui.raised} transform="translate(0 3)" />
      <rect y="14" width="46" height="90" fill={ui.surface} />
      <rect x="46.5" y="14" width="133.5" height="60" fill={ui.editor} />
      <rect x="46.5" y="74" width="133.5" height="30" fill={ui.surface} />
      <path d="M46.5 74H180" stroke={ui.accentText} strokeWidth="1.2" />
      {[0, 1, 2, 3].map((row) => (
        <rect key={row} x={row === 0 || row === 3 ? 7 : 13} y={22 + row * 9} width={[26, 24, 18, 22][row]} height="3" rx="1" fill={row === 1 ? ui.accentText : ui.textOff} />
      ))}
      {code.map((line, row) =>
        line.map(([x, width, color], index) => (
          <rect key={`${row}.${index}`} x={56 + x} y={23 + row * 9} width={width} height="3" rx="1" fill={color} />
        )),
      )}
      <rect x="56" y="81" width="44" height="3" rx="1" fill={ui.text2} />
      <rect x="56" y="89" width="66" height="3" rx="1" fill={ui.text3} />
      <path d="M8 108q3 3 7-1" stroke={ui.accentText} strokeWidth="1.2" fill="none" strokeLinecap="round" />
    </svg>
  );
}
