import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

interface LockEntry {
  version?: string;
  license?: string;
  dev?: boolean;
  optional?: boolean;
  devOptional?: boolean;
}

/** Packages that come without a licence file, and where its text is. */
const ELSEWHERE: Record<string, string> = {
  pyodide:
    'Mozilla Public License 2.0, https://www.mozilla.org/MPL/2.0/\nSource code: https://github.com/pyodide/pyodide\n\n' +
    'Contains CPython, Copyright (c) 2001 Python Software Foundation, under the PSF License Agreement,\n' +
    'https://docs.python.org/3/license.html',
  'railroad-diagrams': 'CC0 1.0 Universal, https://creativecommons.org/publicdomain/zero/1.0/',
};

/**
 * The licences of everything the built site contains. Most of them ask for
 * their text to travel with the software, so the build puts it into the site.
 */
export async function collectLicenses(root: string): Promise<string> {
  const lock = JSON.parse(await readFile(join(root, 'package-lock.json'), 'utf8')) as { packages: Record<string, LockEntry> };
  const shipped = Object.entries(lock.packages).filter(
    ([path, { dev, optional, devOptional }]) => path !== '' && !dev && !optional && !devOptional,
  );
  const sections = await Promise.all(
    shipped.map(async ([path, { version, license }]) => {
      const name = path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
      const text = ELSEWHERE[name] ?? (await licenseText(join(root, path)));
      if (!text) throw new Error(`${name} has no licence text. Add it to build/licenses.ts.`);
      return `${name} ${version} (${license})\n${'-'.repeat(72)}\n${text.trim()}\n`;
    }),
  );
  const intro = 'DuckCode contains the following software and fonts. See also THIRD_PARTY_NOTICES.md in its repository.\n';
  return [intro, ...sections].join(`\n${'='.repeat(72)}\n\n`);
}

async function licenseText(folder: string): Promise<string> {
  const names = (await readdir(folder)).filter((name) => /^(licen[cs]e|copying|notice)/i.test(name)).sort();
  const texts = await Promise.all(names.map((name) => readFile(join(folder, name), 'utf8')));
  return texts.join('\n\n');
}
