import { create } from 'zustand';
import { applyTheme, getTheme, THEMES, type ThemeId } from '../design/themes';
import { loadCodeFont } from './fonts';

export const CODE_FONTS = [
  { id: 'jetbrains-mono', name: 'JetBrains Mono', family: "'JetBrains Mono Variable'" },
  { id: 'geist-mono', name: 'Geist Mono', family: "'Geist Mono Variable'" },
  { id: 'fira-code', name: 'Fira Code', family: "'Fira Code Variable'" },
  { id: 'source-code-pro', name: 'Source Code Pro', family: "'Source Code Pro Variable'" },
  { id: 'cascadia-code', name: 'Cascadia Code', family: "'Cascadia Code'" },
  { id: 'commit-mono', name: 'Commit Mono', family: "'Commit Mono'" },
  { id: 'ibm-plex-mono', name: 'IBM Plex Mono', family: "'IBM Plex Mono'" },
  { id: 'system', name: 'System monospace', family: 'ui-monospace' },
] as const;

export type CodeFontId = (typeof CODE_FONTS)[number]['id'];

export interface Settings {
  theme: ThemeId;
  motion: 'system' | 'full' | 'reduced';

  fontFamily: CodeFontId;
  fontSize: number;
  lineHeight: number;
  ligatures: boolean;
  tabSize: number;
  insertSpaces: boolean;
  wordWrap: boolean;
  minimap: boolean;
  lineNumbers: 'on' | 'relative' | 'off';
  stickyScroll: boolean;
  showWhitespace: boolean;

  autoSave: boolean;
  formatOnSave: boolean;
  confirmDelete: boolean;

  terminalFontSize: number;
  terminalCursorBlink: boolean;

  previewAutoRefresh: boolean;
  previewLoopGuard: boolean;
  /** Minutes before a running program is stopped. 0 means never. */
  runLimitMinutes: number;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'duck-dark',
  motion: 'system',

  fontFamily: 'jetbrains-mono',
  fontSize: 14,
  lineHeight: 1.6,
  ligatures: true,
  tabSize: 2,
  insertSpaces: true,
  wordWrap: false,
  minimap: true,
  lineNumbers: 'on',
  stickyScroll: true,
  showWhitespace: false,

  autoSave: true,
  formatOnSave: false,
  confirmDelete: true,

  terminalFontSize: 13,
  terminalCursorBlink: true,

  previewAutoRefresh: true,
  previewLoopGuard: true,
  runLimitMinutes: 5,
};

const STORAGE_KEY = 'duckcode:settings';

/** Accepts only known keys with plausible values, whatever is in storage. */
export function sanitizeSettings(input: unknown): Settings {
  const result: Settings = { ...DEFAULT_SETTINGS };
  if (typeof input !== 'object' || input === null) return result;
  const source = input as Record<string, unknown>;

  const pick = <K extends keyof Settings>(key: K, valid: (value: unknown) => boolean): void => {
    if (key in source && valid(source[key])) result[key] = source[key] as Settings[K];
  };
  const between = (min: number, max: number) => (value: unknown) =>
    typeof value === 'number' && value >= min && value <= max;
  const oneOf = (values: readonly unknown[]) => (value: unknown) => values.includes(value);
  const flag = (value: unknown): boolean => typeof value === 'boolean';

  pick('theme', oneOf(THEMES.map((theme) => theme.id)));
  pick('motion', oneOf(['system', 'full', 'reduced']));
  pick('fontFamily', oneOf(CODE_FONTS.map((font) => font.id)));
  pick('fontSize', between(8, 32));
  pick('lineHeight', between(1.2, 2.4));
  pick('tabSize', between(1, 8));
  pick('lineNumbers', oneOf(['on', 'relative', 'off']));
  pick('terminalFontSize', between(8, 28));
  pick('runLimitMinutes', between(0, 120));
  for (const key of [
    'ligatures', 'insertSpaces', 'wordWrap', 'minimap', 'stickyScroll', 'showWhitespace', 'autoSave',
    'formatOnSave', 'confirmDelete', 'terminalCursorBlink', 'previewAutoRefresh', 'previewLoopGuard',
  ] as const) {
    pick(key, flag);
  }
  return result;
}

function read(): Settings {
  try {
    return sanitizeSettings(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null'));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export const useSettings = create<Settings>(() => read());

export function updateSettings(patch: Partial<Settings>): void {
  const next = sanitizeSettings({ ...useSettings.getState(), ...patch });
  useSettings.setState(next);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Private windows may refuse storage. The setting still applies until reload.
  }
}

export function resetSettings(): void {
  updateSettings(DEFAULT_SETTINGS);
}

export function codeFontStack(id: CodeFontId): string {
  const font = CODE_FONTS.find((entry) => entry.id === id) ?? CODE_FONTS[0];
  return `${font.family}, ui-monospace, 'Cascadia Mono', Consolas, Menlo, monospace`;
}

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

export function prefersReducedMotion(): boolean {
  const { motion } = useSettings.getState();
  return motion === 'reduced' || (motion === 'system' && reducedMotion.matches);
}

/** Keeps the page in step with the settings, also when another tab changes them. */
export function startSettingsSync(): void {
  const apply = (): void => {
    const settings = useSettings.getState();
    const root = document.documentElement;
    applyTheme(getTheme(settings.theme));
    root.style.setProperty('--font-code', codeFontStack(settings.fontFamily));
    void loadCodeFont(settings.fontFamily).catch(() => undefined);
    root.dataset.motion = prefersReducedMotion() ? 'reduced' : 'full';
  };
  apply();
  useSettings.subscribe(apply);
  reducedMotion.addEventListener('change', apply);
  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY) useSettings.setState(read());
  });
}
