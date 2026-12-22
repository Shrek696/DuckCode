import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { collectLicenses } from '../../../build/licenses';

const { dependencies } = JSON.parse(readFileSync('package.json', 'utf8')) as { dependencies: Record<string, string> };

describe('third-party notices', () => {
  it('ship a licence text for every dependency', async () => {
    const text = await collectLicenses(process.cwd());
    for (const name of Object.keys(dependencies)) expect(text).toContain(`\n${name} `);
  });

  it('name every dependency', () => {
    const notices = readFileSync('THIRD_PARTY_NOTICES.md', 'utf8').toLowerCase().replace(/[^a-z0-9]+/g, ' ');
    // Families of packages are named once.
    const nameOf = (name: string): string =>
      name.replace(/^@xterm\/.*/, 'xterm').replace(/^@shikijs\/.*/, 'shiki').replace(/^@astral-sh\/ruff.*/, 'ruff').replace(/^react-dom$/, 'react')
        .replace(/^@[^/]+\//, '').replace(/-wasm$/, '').replace(/[^a-z0-9]+/g, ' ');
    const missing = Object.keys(dependencies).filter((name) => !notices.includes(nameOf(name)));
    expect(missing).toEqual([]);
  });
});
