import type { FileEntry } from '../shared/types';

/** The starter files as plain text, exactly as they are in ./files. */
const sources = import.meta.glob<string>('./files/**/*', { eager: true, query: '?raw', import: 'default' });

export function files(template: string): FileEntry[] {
  const base = `./files/${template}/`;
  return Object.entries(sources)
    .filter(([path]) => path.startsWith(base))
    .map(([path, content]) => ({ path: `/${path.slice(base.length)}`, content: content.replaceAll('\r\n', '\n') }));
}
