/**
 * Measures how fast DuckCode feels, in a real browser and against a production
 * build that is being served:
 *
 *   npm run build && npm run preview
 *   node tests/perf/measure.mjs http://localhost:4173/
 *
 * Prints a Markdown table. The numbers in docs/ARCHITECTURE.md come from here.
 */
import { cpus, platform, totalmem } from 'node:os';
import { gzipSync } from 'node:zlib';
import { chromium } from '@playwright/test';

const url = process.argv[2] ?? 'http://localhost:4173/';
const rows = [];
const note = (what, value) => {
  rows.push([what, value]);
  console.error(`${what}: ${value}`);
};
const ms = (value) => (value < 1000 ? `${Math.round(value)} ms` : `${(value / 1000).toFixed(1)} s`);

const browser = await chromium.launch({ channel: 'chromium' });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
const page = await context.newPage();

/** What a host with ordinary compression would send. */
let transferred = 0;
page.on('response', async (response) => {
  const body = await response.body().catch(() => null);
  if (body) transferred += /\.(woff2|png)$/.test(response.url()) ? body.length : gzipSync(body).length;
});

const time = async (work) => {
  const start = performance.now();
  await work();
  return performance.now() - start;
};
const heading = page.getByRole('heading', { level: 1 });
const colouredCode = page.locator('.monaco-editor .view-line span span').first();
const status = page.locator('footer').getByRole('status');
const home = async () => {
  await page.getByRole('button', { name: 'Start page' }).click();
  await heading.waitFor();
};
const open = async (template) => {
  await page.getByRole('button', { name: template }).click();
  await colouredCode.waitFor({ timeout: 60_000 });
};
const run = async () => {
  await page.keyboard.press('Control+Enter');
  await status.filter({ hasText: 'Finished' }).waitFor({ timeout: 90_000 });
};

note('Start page, first visit', ms(await time(async () => {
  await page.goto(url);
  await heading.waitFor();
})));
await page.waitForLoadState('networkidle');
note('Download for the start page, compressed', `${Math.round(transferred / 1024)} kB`);

transferred = 0;
note('Project opened and code coloured, first time', ms(await time(() => open(/^Python/))));
await page.waitForLoadState('networkidle');
note('Download for the editor, compressed', `${(transferred / 1024 / 1024).toFixed(1)} MB`);

for (const [name, template] of [['Python', null], ['JavaScript', /^JavaScript/], ['SQL', /^SQL/]]) {
  if (template) {
    await home();
    const opened = await time(() => open(template));
    if (name === 'JavaScript') note('Project opened and code coloured, later', ms(opened));
  }
  note(`${name}, first run with its download`, ms(await time(run)));
  // The next worker is started in advance. Give it the moment a person would.
  await page.waitForTimeout(1500);
  note(`${name}, second run`, ms(await time(run)));
}

// 5,000 files, imported as a ZIP file the way a user would.
const { zipSync, strToU8 } = await import('fflate');
const files = {};
for (let i = 0; i < 5000; i++) {
  files[`big/folder${i % 50}/file${i}.js`] = strToU8(`${`const value${i} = ${i}; // some ordinary code\n`.repeat(30)}${i % 100 === 0 ? 'needle();\n' : ''}`);
}
await home();
const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Import ZIP' }).click()]);
note('ZIP file with 5,000 files imported', ms(await time(async () => {
  await chooser.setFiles({ name: 'big.zip', mimeType: 'application/zip', buffer: Buffer.from(zipSync(files, { level: 1 })) });
  await page.getByRole('treeitem').first().waitFor({ timeout: 60_000 });
})));
await page.keyboard.press('Control+Shift+KeyF');
await page.getByRole('textbox', { name: 'Search in all files' }).fill('needle');
await page.getByText('50 matches in 50 files').waitFor();
// Typing starts the search again. From here on the worker knows the files.
note('Search in those 5,000 files, 6.6 MB', ms(await time(async () => {
  await page.getByRole('textbox', { name: 'Search in all files' }).fill('needle()');
  await page.getByText('50 matches in 50 files').waitFor();
})));

await browser.close();
const machine = `${cpus()[0].model.trim()}, ${cpus().length} threads, ${Math.round(totalmem() / 2 ** 30)} GB, ${platform()}`;
console.log(`| What | Measured |\n| --- | --- |\n${rows.map((row) => `| ${row.join(' | ')} |`).join('\n')}\n\nOn ${machine}.`);
