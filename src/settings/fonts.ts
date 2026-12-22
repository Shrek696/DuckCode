import type { CodeFontId } from './settings';

/** Fonts other than the default are only fetched when someone picks them. */
const LOADERS: Partial<Record<CodeFontId, () => Promise<unknown>>> = {
  'geist-mono': () => import('@fontsource-variable/geist-mono/wght.css'),
  'fira-code': () => import('@fontsource-variable/fira-code/wght.css'),
  'source-code-pro': () => import('@fontsource-variable/source-code-pro/wght.css'),
  'cascadia-code': () => Promise.all([import('@fontsource/cascadia-code/400.css'), import('@fontsource/cascadia-code/700.css')]),
  'commit-mono': () => Promise.all([import('@fontsource/commit-mono/400.css'), import('@fontsource/commit-mono/700.css')]),
  'ibm-plex-mono': () => Promise.all([import('@fontsource/ibm-plex-mono/400.css'), import('@fontsource/ibm-plex-mono/700.css')]),
};

export async function loadCodeFont(id: CodeFontId): Promise<void> {
  await LOADERS[id]?.();
}
