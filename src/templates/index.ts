import type { FileSnapshot } from '../shared/types';
import type { RuntimeId } from '../runtime/types';

export interface Template {
  id: string;
  name: string;
  description: string;
  /** Extension whose badge the template wears. */
  badge: string | null;
  /** Files that are open at the start. The first one is in front. */
  open: string[];
  /** Page to show next to the code. */
  page?: string;
  /** The template needs this runtime to be of any use. */
  runtime?: RuntimeId;
}

export const TEMPLATES: readonly Template[] = [
  {
    id: 'web',
    name: 'HTML, CSS and JavaScript',
    description: 'A colour picker with a live preview',
    badge: '.html',
    open: ['/script.js', '/index.html', '/style.css'],
    page: '/index.html',
  },
  {
    id: 'javascript',
    name: 'JavaScript',
    description: 'Modules, JSON data and console output',
    badge: '.js',
    open: ['/main.js', '/stats.js'],
    runtime: 'javascript',
  },
  {
    id: 'typescript',
    name: 'TypeScript',
    description: 'Typed classes, checked while you type',
    badge: '.ts',
    open: ['/main.ts', '/inventory.ts'],
    runtime: 'typescript',
  },
  {
    id: 'python',
    name: 'Python',
    description: 'Reads a CSV file and draws a chart in the terminal',
    badge: '.py',
    open: ['/main.py', '/report.py'],
    runtime: 'python',
  },
  {
    id: 'sql',
    name: 'SQL',
    description: 'A SQLite bookshop with tables and joins',
    badge: '.sql',
    open: ['/bookshop.sql', '/queries.sql'],
    runtime: 'sql',
  },
  {
    id: 'empty',
    name: 'Empty project',
    description: 'Nothing in it yet',
    badge: null,
    open: [],
  },
];

export async function templateFiles(id: string): Promise<FileSnapshot> {
  const { files } = await import('./files');
  return { files: files(id), dirs: [] };
}
