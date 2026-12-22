import { create } from 'zustand';
import { getTheme } from '../design/themes';
import type { PreviewEvent, PreviewSession, PreviewState } from '../preview/types';
import { createRuntimeManager } from '../runtime';
import type { Breakpoint, ConsoleLevel, RunLimits, RuntimeManager } from '../runtime/types';
import { codeFontStack, prefersReducedMotion, useSettings } from '../settings/settings';
import type { SourceLocation } from '../shared/types';
import type { TerminalAppearance, TerminalSession } from '../terminal/types';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Icon } from '../ui/Icon';
import { toast } from '../ui/toast';
import { basename } from '../vfs/paths';
import { openFile, togglePreview, useWorkspace } from '../workbench/workspace';
import { showDialog } from './dialogs';
import styles from './dialogs.module.css';
import { getEditor, saveAll } from './editor-service';
import { loadPreview, loadTerminal } from './modules';
import { addProblem, clearProblems } from './problems';
import { changeProject, currentProject, onProjectClose, useProjectStore } from './project';
import { findPages, resolveTarget, type Target } from './run-target';
import { resetRuns, trackRun } from './runs';

/** Everything that executes code: runtimes, terminal and preview of the open project. */

let manager: RuntimeManager | null = null;

export function runtimes(): RuntimeManager {
  if (!manager) {
    manager = createRuntimeManager();
    manager.setAuthorizer(ensureTrusted);
  }
  return manager;
}

/** What the Run button would do right now. */
export function currentTarget(): Target {
  const { meta, fs } = currentProject();
  const { layout } = useWorkspace.getState();
  const active = layout.groups.find((group) => group.id === layout.activeGroup)?.active ?? null;
  return resolveTarget(fs, meta.settings.runTarget, active, (path) => runnable(path));
}

/** The runtime for a file, unless this browser can't start it. */
export function runnable(path: string) {
  const runtime = runtimes().forPath(path);
  return runtime?.availability.ok ? runtime : null;
}

export function breakpoints(): Breakpoint[] {
  return Object.entries(useWorkspace.getState().breakpoints).flatMap(([path, lines]) => lines.map((line) => ({ path, line })));
}

export function runLimits(): Partial<RunLimits> {
  return { timeMs: useSettings.getState().runLimitMinutes * 60_000 };
}

/** Points the SQL session at the project's database file, or at a temporary database. */
function bindDatabase(): void {
  const { meta, fs } = currentProject();
  const path = meta.settings.database;
  runtimes().sql.open(
    path
      ? { read: () => (fs.exists(path) ? fs.readBytes(path) : null), write: (bytes) => fs.writeFile(path, bytes, { origin: 'runtime' }) }
      : null,
  );
}

/** Called when the workspace opens. Everything started from here on ends with the project. */
export function startEngines(): void {
  bindDatabase();
  const stop = useProjectStore.subscribe((state, previous) => {
    if (state.meta && previous.meta && state.meta.settings.database !== previous.meta.settings.database) bindDatabase();
  });
  onProjectClose(() => {
    stop();
    manager?.stopAll();
    manager?.reset();
    resetRuns();
  });
}

/* ------------------------------------------------------------- Consent ----- */

let asking: Promise<boolean> | null = null;

/** Imported code runs nothing until the user has agreed to it once. */
export function ensureTrusted(): Promise<boolean> {
  const { meta } = currentProject();
  if (meta.trusted) return Promise.resolve(true);
  asking ??= askForTrust().finally(() => {
    asking = null;
  });
  return asking;
}

async function askForTrust(): Promise<boolean> {
  const { meta } = currentProject();
  const from = {
    github: () => (meta.origin.type === 'github' ? `the GitHub repository ${meta.origin.repo}` : ''),
    zip: () => 'a ZIP file',
    folder: () => 'a folder on your computer',
    copy: () => 'a copy of an imported project',
    template: () => 'a template',
  }[meta.origin.type]();
  const agreed = await showDialog<boolean>((close) => (
    <Dialog
      role="alertdialog"
      title={`Run code from ${meta.name}?`}
      description={`This project came from ${from}. Nothing in it has been run so far.`}
      onClose={() => close(false)}
      onSubmit={() => close(true)}
      width={480}
      footer={
        <>
          <Button onClick={() => close(false)}>Don’t run</Button>
          <Button variant="primary" submit data-autofocus>
            Trust and run
          </Button>
        </>
      }
    >
      <ul className={styles.facts}>
        <li>
          <Icon name="shield-check" /> The code runs in a sandbox, apart from DuckCode and your other projects.
        </li>
        <li>
          <Icon name={meta.settings.network ? 'globe' : 'globe-off'} />
          {meta.settings.network
            ? 'Network access is on for this project, so the code can send data out.'
            : 'It has no network access unless you turn it on for this project.'}
        </li>
        <li>
          <Icon name="files" /> It can read and change the files of this project. Deleted files go to the bin.
        </li>
      </ul>
    </Dialog>
  ));
  if (agreed) await changeProject({ trusted: true });
  return agreed === true;
}

/* ------------------------------------------------------------ Terminal ----- */

let terminal: { projectId: string; ready: Promise<TerminalSession> } | null = null;

export const useTerminalBusy = create<{ busy: boolean }>(() => ({ busy: false }));

export function getTerminal(): Promise<TerminalSession> {
  const { meta, fs } = currentProject();
  if (terminal?.projectId === meta.id) return terminal.ready;
  const ready = loadTerminal().then(({ createTerminal }) => {
    const session = createTerminal(
      {
        fs,
        runtimes: runtimes(),
        projectName: meta.name,
        networkAllowed: () => currentProject().meta.settings.network,
        sqlDatabase: () => currentProject().meta.settings.database,
        limits: runLimits,
        breakpoints,
        saveAll: async () => saveAll(),
        openFile: (path, location) => openFile(path, { location }),
        openPreview: (entry) => void showPage(entry),
        typeCheck: async (paths) => (await getEditor()).documents.typeCheck(paths),
        onRun: trackRun,
      },
      terminalAppearance(),
    );
    session.onBusy((busy) => useTerminalBusy.setState({ busy }));
    const unsubscribe = useSettings.subscribe(() => session.setAppearance(terminalAppearance()));
    onProjectClose(() => {
      unsubscribe();
      session.dispose();
      terminal = null;
      useTerminalBusy.setState({ busy: false });
    });
    return session;
  });
  terminal = { projectId: meta.id, ready };
  ready.catch(() => {
    terminal = null;
  });
  return ready;
}

function terminalAppearance(): TerminalAppearance {
  const settings = useSettings.getState();
  const { ui, ansi, highContrast } = getTheme(settings.theme);
  return {
    minimumContrast: highContrast ? 7 : 4.5,
    theme: {
      ...ansi,
      background: ui.surface,
      foreground: ansi.white,
      cursor: ui.accentText,
      cursorAccent: ui.surface,
      selectionBackground: ui.selection,
      scrollbarSliderBackground: ui.lineStrong,
      scrollbarSliderHoverBackground: ui.textOff,
      scrollbarSliderActiveBackground: ui.text3,
    },
    fontFamily: codeFontStack(settings.fontFamily),
    fontSize: settings.terminalFontSize,
    lineHeight: 1.35,
    cursorBlink: settings.terminalCursorBlink && !prefersReducedMotion(),
  };
}

/* ------------------------------------------------------------- Preview ----- */

export interface PreviewMessage {
  id: number;
  level: ConsoleLevel;
  text: string;
  location?: SourceLocation;
  count: number;
}

interface PreviewStore {
  state: PreviewState;
  /** The HTML file on show. */
  page: string | null;
  messages: readonly PreviewMessage[];
  /** Errors since the page was loaded, for the overlay. */
  errors: readonly { message: string; stack?: string; location?: SourceLocation }[];
  loads: number;
}

const IDLE: PreviewStore = { state: 'idle', page: null, messages: [], errors: [], loads: 0 };
const MAX_MESSAGES = 1000;

export const usePreview = create<PreviewStore>(() => IDLE);

let preview: { projectId: string; ready: Promise<PreviewSession> } | null = null;
let nextMessage = 1;

export function getPreview(): Promise<PreviewSession> {
  const { meta } = currentProject();
  if (preview?.projectId === meta.id) return preview.ready;
  const ready = loadPreview().then(({ createPreviewSession }) => {
    const session = createPreviewSession();
    session.on(receive);
    const stopWatching = refreshOnChange();
    onProjectClose(() => {
      stopWatching();
      session.dispose();
      preview = null;
      usePreview.setState(IDLE);
    });
    return session;
  });
  preview = { projectId: meta.id, ready };
  ready.catch(() => {
    preview = null;
  });
  return ready;
}

/** Loads a page and brings the preview into view. */
export async function showPage(entry?: string): Promise<void> {
  const { fs } = currentProject();
  const page = entry ?? usePreview.getState().page ?? findPages(fs)[0];
  if (!page) {
    togglePreview(true);
    return;
  }
  saveAll();
  if (!(await ensureTrusted())) return;
  togglePreview(true);
  await loadPage(page);
}

async function loadPage(page: string): Promise<void> {
  const { meta, fs } = currentProject();
  clearProblems('preview');
  usePreview.setState(({ loads }) => ({ page, errors: [], messages: [], loads: loads + 1 }));
  const session = await getPreview();
  await session.load(fs.snapshot(), page, {
    network: meta.settings.network,
    loopGuard: useSettings.getState().previewLoopGuard,
  });
}

export async function refreshPage(): Promise<void> {
  const { page } = usePreview.getState();
  saveAll();
  if (page && currentProject().fs.exists(page) && currentProject().meta.trusted) await loadPage(page);
}

/**
 * Shows the page in a window of its own. The window is only a frame: the page
 * itself sits in the same kind of sandbox as in the panel.
 */
export async function openPreviewWindow(page: string): Promise<void> {
  if (!(await ensureTrusted())) return;
  const popup = window.open('', '_blank', 'popup,width=1280,height=820');
  if (!popup) {
    toast({ tone: 'warning', title: 'The browser blocked the window', detail: 'Allow pop-ups for DuckCode and try again.' });
    return;
  }
  const { meta, fs } = currentProject();
  popup.document.title = `${basename(page)}, ${meta.name}`;
  popup.document.body.style.cssText = 'margin:0;height:100vh;overflow:hidden;background:#fff';
  const holder = popup.document.createElement('div');
  holder.style.cssText = 'position:absolute;inset:0';
  popup.document.body.append(holder);
  const { createPreviewSession } = await loadPreview();
  const session = createPreviewSession();
  session.on((event) => {
    if (event.type !== 'state' && event.type !== 'navigated') receive(event);
  });
  session.mount(holder);
  const close = (): void => session.dispose();
  popup.addEventListener('pagehide', close);
  onProjectClose(() => {
    close();
    popup.close();
  });
  await session.load(fs.snapshot(), page, {
    network: meta.settings.network,
    loopGuard: useSettings.getState().previewLoopGuard,
  });
}

export async function stopPage(): Promise<void> {
  if (usePreview.getState().state === 'idle') return;
  (await getPreview()).stop();
}

export function clearPreviewMessages(): void {
  usePreview.setState({ messages: [], errors: [] });
}

export function dismissPreviewErrors(): void {
  usePreview.setState({ errors: [] });
}

function receive(event: PreviewEvent): void {
  switch (event.type) {
    case 'state':
      usePreview.setState({ state: event.state });
      return;
    case 'console':
      say(event.level, event.text, event.location);
      return;
    case 'error': {
      const { message, stack, location } = event;
      say('error', stack && !stack.includes(message) ? `${message}\n${stack}` : (stack ?? message), location);
      usePreview.setState(({ errors }) => ({ errors: [...errors.slice(-19), { message, stack, location }] }));
      if (location) {
        addProblem('preview', {
          path: location.path,
          line: location.line,
          column: location.column ?? 1,
          severity: 'error',
          message,
          source: 'Preview',
        });
      }
      return;
    }
    case 'missing':
      say('warn', `${event.url} was not found in this project.${event.from ? ` It is used by ${event.from}.` : ''}`);
      return;
    case 'blocked':
      say('warn', `${event.url} was blocked. Network access is off for this project.`);
      return;
    case 'clear':
      usePreview.setState({ messages: [] });
      return;
    case 'navigated':
      usePreview.setState({ page: event.path });
  }
}

function say(level: ConsoleLevel, text: string, location?: SourceLocation): void {
  usePreview.setState(({ messages }) => {
    const last = messages.at(-1);
    if (last && last.text === text && last.level === level && last.location?.line === location?.line) {
      return { messages: [...messages.slice(0, -1), { ...last, count: last.count + 1 }] };
    }
    const entry: PreviewMessage = { id: nextMessage++, level, text, count: 1, ...(location && { location }) };
    return { messages: [...messages.slice(-MAX_MESSAGES + 1), entry] };
  });
}

/** Files that can't change what a page looks like don't reload it. */
const IRRELEVANT = /\.(py|sql|md|php|c|h|cpp|rs|go|java|cs|kt|swift|db|sqlite)$/i;

function refreshOnChange(): () => void {
  const { fs } = currentProject();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = fs.subscribe((events) => {
    const { state, page } = usePreview.getState();
    if (!useSettings.getState().previewAutoRefresh || !useWorkspace.getState().preview.open) return;
    if (!page || state === 'idle' || state === 'stopped') return;
    if (events.every((event) => IRRELEVANT.test(event.path))) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (useProjectStore.getState().fs === fs && fs.exists(page)) void loadPage(page);
    }, 300);
  });
  return () => {
    clearTimeout(timer);
    stop();
  };
}
