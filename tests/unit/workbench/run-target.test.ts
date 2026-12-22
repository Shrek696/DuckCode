import { describe, expect, it } from 'vitest';
import { findPages, findPrograms, resolveTarget, scriptsOfPage } from '../../../src/app/run-target';
import type { RuntimeDescriptor } from '../../../src/runtime/types';
import { MemoryFs } from '../../../src/vfs/memory-fs';

const runtimes: Record<string, string> = { '.py': 'python', '.js': 'javascript', '.ts': 'typescript', '.sql': 'sql', '.c': 'c', '.h': 'c' };
const findRuntime = (path: string): RuntimeDescriptor | null => {
  const id = runtimes[path.slice(path.lastIndexOf('.'))];
  return id ? ({ id } as unknown as RuntimeDescriptor) : null;
};

function project(files: Record<string, string>): MemoryFs {
  const fs = new MemoryFs('test');
  for (const [path, content] of Object.entries(files)) fs.writeFile(path, content);
  return fs;
}

const target = (fs: MemoryFs, active: string | null, setting: Parameters<typeof resolveTarget>[1] = { type: 'auto' }) => {
  const result = resolveTarget(fs, setting, active, findRuntime);
  return result.kind === 'none' ? result.reason : `${result.kind} ${result.path}`;
};

describe('resolveTarget', () => {
  const web = project({
    '/index.html': '<script type="module" src="./src/app.js"></script><link href="style.css">',
    '/src/app.js': "import { draw } from './draw';\nconst later = import('./later.js');",
    '/src/draw.ts': 'export const draw = 1;',
    '/src/later.js': '',
    '/style.css': '',
    '/tools/build.js': 'console.log(1)',
    '/README.md': '',
  });

  it('shows the page for everything the page is made of', () => {
    expect(scriptsOfPage(web, '/index.html')).toEqual(new Set(['/src/app.js', '/src/draw.ts', '/src/later.js']));
    for (const file of ['/index.html', '/src/app.js', '/src/draw.ts', '/style.css', '/README.md', null]) {
      expect(target(web, file)).toBe('page /index.html');
    }
  });

  it('runs scripts that belong to no page as programs', () => {
    expect(target(web, '/tools/build.js')).toBe('program /tools/build.js');
  });

  it('runs the open file, or finds the main program', () => {
    const fs = project({ '/main.py': '', '/lib/util.py': '', '/notes.txt': '' });
    expect(target(fs, '/lib/util.py')).toBe('program /lib/util.py');
    expect(target(fs, '/notes.txt')).toBe('program /main.py');
    expect(target(fs, null)).toBe('program /main.py');
  });

  it('follows a fixed choice as long as the file exists', () => {
    const fs = project({ '/main.py': '', '/other.py': '', '/index.html': '' });
    expect(target(fs, '/main.py', { type: 'file', path: '/other.py' })).toBe('program /other.py');
    expect(target(fs, '/main.py', { type: 'preview', path: '/index.html' })).toBe('page /index.html');
    expect(target(fs, '/main.py', { type: 'file', path: '/gone.py' })).toBe('program /main.py');
  });

  it('says why nothing can run', () => {
    expect(target(project({ '/lib.rs': '' }), '/lib.rs')).toMatch(/can be edited here, but not run/);
    expect(target(project({}), null)).toMatch(/nothing to run yet/);
  });
});

describe('candidates', () => {
  it('ranks start pages and main programs, and skips headers and packages', () => {
    const fs = project({
      '/docs/index.html': '', '/index.html': '', '/about.html': '',
      '/node_modules/x/index.html': '', '/util.h': '', '/zeta.py': '', '/src/main.c': '', '/main.py': '',
    });
    expect(findPages(fs)).toEqual(['/index.html', '/about.html', '/docs/index.html']);
    expect(findPrograms(fs, findRuntime)).toEqual(['/main.py', '/src/main.c', '/zeta.py']);
  });
});
