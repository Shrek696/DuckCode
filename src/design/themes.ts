/**
 * Every colour in DuckCode starts here. One definition feeds three consumers:
 * the interface (CSS variables), the editor (a Monaco theme) and the terminal
 * (an xterm theme), so they can never drift apart.
 *
 * The brand hues come from the logo: duck yellow, beak orange, glint cyan,
 * outline navy and lens black.
 */

export type ThemeId = 'duck-dark' | 'midnight' | 'high-contrast' | 'light';

export interface UiColors {
  /** Deepest layer: title bar, status bar, gaps. */
  frame: string;
  editor: string;
  /** Side bars and panels. */
  surface: string;
  /** Inputs, hovered rows, inactive controls. */
  raised: string;
  /** Menus, dialogs, tooltips. */
  overlay: string;
  line: string;
  lineStrong: string;

  text: string;
  text2: string;
  text3: string;
  textOff: string;

  /** Duck yellow as a fill. */
  accent: string;
  accentHover: string;
  accentPress: string;
  onAccent: string;
  /** Duck yellow (or its readable relative) as text on a surface. */
  accentText: string;
  accentWash: string;
  accentWashStrong: string;
  /** Lines that mark a place: the waterline, the active tab. */
  mark: string;

  /** The glint on the sunglasses: focus, links, information. */
  glint: string;
  glintWash: string;
  /** Beak and wing: something is moving. */
  warm: string;
  warmText: string;
  warmWash: string;
  bad: string;
  badText: string;
  badWash: string;

  selection: string;
  shadow: string;
  scrim: string;
  waterTop: string;
  waterDeep: string;
}

export interface SyntaxColors {
  text: string;
  comment: string;
  keyword: string;
  string: string;
  escape: string;
  number: string;
  function: string;
  type: string;
  variable: string;
  property: string;
  operator: string;
  tag: string;
  attribute: string;
  regexp: string;
  invalid: string;
}

export interface AnsiColors {
  black: string;
  red: string;
  green: string;
  yellow: string;
  blue: string;
  magenta: string;
  cyan: string;
  white: string;
  brightBlack: string;
  brightRed: string;
  brightGreen: string;
  brightYellow: string;
  brightBlue: string;
  brightMagenta: string;
  brightCyan: string;
  brightWhite: string;
}

export interface Theme {
  id: ThemeId;
  name: string;
  description: string;
  kind: 'dark' | 'light';
  highContrast?: boolean;
  ui: UiColors;
  syntax: SyntaxColors;
  ansi: AnsiColors;
}

const duckDark: Theme = {
  id: 'duck-dark',
  name: 'DuckCode Dark',
  description: 'Lens black, charcoal and duck yellow',
  kind: 'dark',
  ui: {
    frame: '#040406',
    editor: '#09090d',
    surface: '#0f0f14',
    raised: '#1a1a21',
    overlay: '#17171e',
    line: '#20202a',
    lineStrong: '#363643',
    text: '#f4f2e8',
    text2: '#bcbab4',
    text3: '#8f8e97',
    textOff: '#5f5e69',
    accent: '#fde20e',
    accentHover: '#ffec52',
    accentPress: '#e3c900',
    onAccent: '#0b0a02',
    accentText: '#fde20e',
    accentWash: 'rgba(253, 226, 14, 0.09)',
    accentWashStrong: 'rgba(253, 226, 14, 0.17)',
    mark: '#fde20e',
    glint: '#15edfd',
    glintWash: 'rgba(21, 237, 253, 0.13)',
    warm: '#fb7000',
    warmText: '#ff9d52',
    warmWash: 'rgba(251, 112, 0, 0.15)',
    bad: '#ff4d5e',
    badText: '#ff7f8b',
    badWash: 'rgba(255, 77, 94, 0.14)',
    selection: 'rgba(253, 226, 14, 0.22)',
    shadow: '0 1px 0 rgba(255, 255, 255, 0.04) inset, 0 18px 50px -8px rgba(0, 0, 8, 0.85), 0 4px 14px rgba(0, 0, 8, 0.6)',
    scrim: 'rgba(1, 2, 11, 0.72)',
    waterTop: '#0b0c1c',
    waterDeep: '#050509',
  },
  syntax: {
    text: '#ebe9df',
    comment: '#7d7c8a',
    keyword: '#fde20e',
    string: '#ffb676',
    escape: '#ff8a33',
    number: '#ff8a3d',
    function: '#74ecf8',
    type: '#fff2a1',
    variable: '#ebe9df',
    property: '#c9f3f7',
    operator: '#b3b1ab',
    tag: '#fde20e',
    attribute: '#fff2a1',
    regexp: '#ff9d6b',
    invalid: '#ff7f8b',
  },
  ansi: {
    black: '#17171e',
    red: '#ff6b78',
    green: '#a6e58f',
    yellow: '#fde20e',
    blue: '#7fa8ff',
    magenta: '#ff9ad2',
    cyan: '#5fe9f7',
    white: '#ebe9df',
    brightBlack: '#8f8e97',
    brightRed: '#ff98a1',
    brightGreen: '#c6f2b5',
    brightYellow: '#fff07a',
    brightBlue: '#a9c4ff',
    brightMagenta: '#ffbfe3',
    brightCyan: '#a5f4fc',
    brightWhite: '#ffffff',
  },
};

const midnight: Theme = {
  id: 'midnight',
  name: 'Midnight',
  description: 'The navy of the duck’s outline, lit by its glint',
  kind: 'dark',
  ui: {
    frame: '#020319',
    editor: '#050722',
    surface: '#080b2c',
    raised: '#12163f',
    overlay: '#0f1338',
    line: '#181d4b',
    lineStrong: '#2d3470',
    text: '#eceeff',
    text2: '#b4b9e0',
    text3: '#8a90c2',
    textOff: '#5b619a',
    accent: '#fde20e',
    accentHover: '#ffec52',
    accentPress: '#e3c900',
    onAccent: '#0a0a14',
    accentText: '#fde20e',
    accentWash: 'rgba(21, 237, 253, 0.10)',
    accentWashStrong: 'rgba(21, 237, 253, 0.18)',
    mark: '#fde20e',
    glint: '#15edfd',
    glintWash: 'rgba(21, 237, 253, 0.15)',
    warm: '#fb7000',
    warmText: '#ff9d52',
    warmWash: 'rgba(251, 112, 0, 0.18)',
    bad: '#ff4d6d',
    badText: '#ff8a9e',
    badWash: 'rgba(255, 77, 109, 0.17)',
    selection: 'rgba(21, 237, 253, 0.24)',
    shadow: '0 1px 0 rgba(255, 255, 255, 0.05) inset, 0 18px 50px -8px rgba(0, 0, 20, 0.85), 0 4px 14px rgba(0, 0, 20, 0.6)',
    scrim: 'rgba(1, 2, 20, 0.74)',
    waterTop: '#0b0f3a',
    waterDeep: '#040620',
  },
  syntax: {
    text: '#e3e6ff',
    comment: '#7d84ba',
    keyword: '#5fe9f7',
    string: '#fde98a',
    escape: '#ffb35c',
    number: '#ffa45c',
    function: '#fde20e',
    type: '#a5c4ff',
    variable: '#e3e6ff',
    property: '#c3d4ff',
    operator: '#a4abdc',
    tag: '#5fe9f7',
    attribute: '#fde98a',
    regexp: '#ff9d8a',
    invalid: '#ff8a9e',
  },
  ansi: {
    black: '#0f1338',
    red: '#ff7088',
    green: '#9be8a8',
    yellow: '#fde20e',
    blue: '#83a4ff',
    magenta: '#f0a0ea',
    cyan: '#5fe9f7',
    white: '#e3e6ff',
    brightBlack: '#8a90c2',
    brightRed: '#ff9eae',
    brightGreen: '#c0f3c8',
    brightYellow: '#fff07a',
    brightBlue: '#b0c4ff',
    brightMagenta: '#f8c6f4',
    brightCyan: '#a5f4fc',
    brightWhite: '#ffffff',
  },
};

const highContrast: Theme = {
  id: 'high-contrast',
  name: 'High Contrast',
  description: 'Pure black, solid borders, at least 7:1 text',
  kind: 'dark',
  highContrast: true,
  ui: {
    frame: '#000000',
    editor: '#000000',
    surface: '#000000',
    raised: '#1c1c1c',
    overlay: '#000000',
    line: '#7a7a7a',
    lineStrong: '#ffffff',
    text: '#ffffff',
    text2: '#f0f0f0',
    text3: '#d0d0d0',
    textOff: '#a0a0a0',
    accent: '#ffe600',
    accentHover: '#fff06b',
    accentPress: '#ffd900',
    onAccent: '#000000',
    accentText: '#ffe600',
    accentWash: 'rgba(255, 230, 0, 0.18)',
    accentWashStrong: 'rgba(255, 230, 0, 0.3)',
    mark: '#ffe600',
    glint: '#00f6ff',
    glintWash: 'rgba(0, 246, 255, 0.22)',
    warm: '#ff8a1f',
    warmText: '#ffab5e',
    warmWash: 'rgba(255, 138, 31, 0.25)',
    bad: '#ff5c6c',
    badText: '#ff9aa4',
    badWash: 'rgba(255, 92, 108, 0.25)',
    selection: 'rgba(0, 246, 255, 0.4)',
    shadow: '0 0 0 1px #ffffff',
    scrim: 'rgba(0, 0, 0, 0.86)',
    waterTop: '#000000',
    waterDeep: '#000000',
  },
  syntax: {
    text: '#ffffff',
    comment: '#b8b8b8',
    keyword: '#ffe600',
    string: '#ffc08a',
    escape: '#ffa14d',
    number: '#ffa14d',
    function: '#6ff6ff',
    type: '#fff7b0',
    variable: '#ffffff',
    property: '#d6fbff',
    operator: '#f0f0f0',
    tag: '#ffe600',
    attribute: '#fff7b0',
    regexp: '#ffb08a',
    invalid: '#ff9aa4',
  },
  ansi: {
    black: '#1c1c1c',
    red: '#ff8590',
    green: '#b6ff9e',
    yellow: '#ffe600',
    blue: '#a6c5ff',
    magenta: '#ffb3e0',
    cyan: '#6ff6ff',
    white: '#ffffff',
    brightBlack: '#d0d0d0',
    brightRed: '#ffb3ba',
    brightGreen: '#d5ffc7',
    brightYellow: '#fff06b',
    brightBlue: '#cadcff',
    brightMagenta: '#ffd1ec',
    brightCyan: '#b3faff',
    brightWhite: '#ffffff',
  },
};

const light: Theme = {
  id: 'light',
  name: 'Light',
  description: 'White paper with outline-navy ink',
  kind: 'light',
  ui: {
    frame: '#e8e9f0',
    editor: '#ffffff',
    surface: '#f4f4f8',
    raised: '#e4e5ed',
    overlay: '#ffffff',
    line: '#d8d9e3',
    lineStrong: '#b4b6c6',
    text: '#04062f',
    text2: '#3c3f63',
    text3: '#5e6182',
    textOff: '#9a9cb3',
    accent: '#fde20e',
    accentHover: '#f2d600',
    accentPress: '#e0c500',
    onAccent: '#04062f',
    accentText: '#7a5f00',
    accentWash: 'rgba(253, 226, 14, 0.30)',
    accentWashStrong: 'rgba(253, 226, 14, 0.55)',
    mark: '#04062f',
    glint: '#00768a',
    glintWash: 'rgba(0, 118, 138, 0.12)',
    warm: '#fb7000',
    warmText: '#ad4300',
    warmWash: 'rgba(251, 112, 0, 0.14)',
    bad: '#d11f36',
    badText: '#b5142a',
    badWash: 'rgba(209, 31, 54, 0.10)',
    selection: 'rgba(253, 226, 14, 0.5)',
    shadow: '0 18px 50px -10px rgba(4, 6, 47, 0.28), 0 3px 12px rgba(4, 6, 47, 0.14)',
    scrim: 'rgba(4, 6, 47, 0.38)',
    waterTop: '#dcdeea',
    waterDeep: '#f1f1f6',
  },
  syntax: {
    text: '#04062f',
    comment: '#696c88',
    keyword: '#7a4b00',
    string: '#a83c00',
    escape: '#c24a00',
    number: '#b04a00',
    function: '#006b80',
    type: '#5c4d00',
    variable: '#04062f',
    property: '#14506b',
    operator: '#3c3f63',
    tag: '#7a4b00',
    attribute: '#6b5a00',
    regexp: '#b0331f',
    invalid: '#b5142a',
  },
  ansi: {
    black: '#04062f',
    red: '#b5142a',
    green: '#2f6b1a',
    yellow: '#7a5f00',
    blue: '#1d46b8',
    magenta: '#94227a',
    cyan: '#006b80',
    white: '#5e6182',
    brightBlack: '#5e6182',
    brightRed: '#d11f36',
    brightGreen: '#3d8522',
    brightYellow: '#8f7000',
    brightBlue: '#2f5fe0',
    brightMagenta: '#b32f95',
    brightCyan: '#00829b',
    brightWhite: '#04062f',
  },
};

export const THEMES: readonly Theme[] = [duckDark, midnight, highContrast, light];

export function getTheme(id: ThemeId): Theme {
  return THEMES.find((theme) => theme.id === id) ?? duckDark;
}

/** Writes the interface colours as CSS variables: `accentText` → `--accent-text`. */
export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement): void {
  for (const [name, value] of Object.entries(theme.ui)) {
    root.style.setProperty(`--${name.replace(/[A-Z0-9]/g, (c) => `-${c.toLowerCase()}`)}`, value);
  }
  root.dataset.theme = theme.id;
  root.style.colorScheme = theme.kind;
}
