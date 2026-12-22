import type { Page } from '@playwright/test';
import { expect, test } from '../../harness/fixture';
import type { TerminalOptions } from '../../harness/terminal';

/** What is on the screen, read from the rows xterm draws. */
const screen = (page: Page): Promise<string> =>
  page.evaluate(() =>
    [...document.querySelectorAll('.xterm-rows > div')].map((row) => row.textContent!.replace(/\u00a0/g, ' ').trimEnd()).join('\n').trimEnd(),
  );

async function open(page: Page, files: Record<string, string> = {}, options: TerminalOptions = {}): Promise<void> {
  await page.evaluate(
    ([f, o]) => {
      if (!o.projectId) localStorage.clear();
      window.terminal = window.harness.openTerminal(f, o);
      window.terminal.session.focus();
    },
    [files, options] as const,
  );
  await expect.poll(() => screen(page)).toContain('❯');
}

const execute = (page: Page, line: string): Promise<number> => page.evaluate((text) => window.terminal.session.execute(text), line);

test('runs a JavaScript program and shows what it prints', async ({ harness }) => {
  await open(harness, { '/main.js': 'console.log("hello", 6 * 7);\nconsole.error("careful");' });
  expect(await screen(harness)).toBe('This terminal works on the files of pond. Type help to see what it can do.\n/ ❯');
  expect(await execute(harness, 'run main.js')).toBe(0);
  await expect.poll(() => screen(harness)).toContain('/ ❯ run main.js\nhello 42\ncareful\n/ ❯');
  expect(await harness.evaluate(() => window.terminal.tracked)).toEqual(['run main.js']);
});

test('takes typed commands, and Ctrl+C ends an endless program', async ({ harness }) => {
  await open(harness, { '/loop.js': 'console.log("started");\nwhile (true) {}' });
  await harness.keyboard.type('run loop.js\n');
  await expect.poll(() => screen(harness)).toContain('started');
  expect(await harness.evaluate(() => window.terminal.session.busy)).toBe(true);
  await harness.keyboard.press('Control+c');
  await expect.poll(() => harness.evaluate(() => window.terminal.session.busy)).toBe(false);
  await harness.keyboard.type('echo $?\n');
  await expect.poll(() => screen(harness)).toMatch(/\^C\n(?:Stopped after .*\n)?\/ ❯ echo \$\?\n130\n\/ ❯$/);
});

test('gives a Python program what is typed', async ({ harness }) => {
  await open(harness, { '/ask.py': 'name = input("Name? ")\nprint("Hi", name + "!")' });
  await harness.keyboard.type('python ask.py\n');
  await expect.poll(() => screen(harness), { timeout: 30_000 }).toContain('Name?');
  await harness.keyboard.type('Adda');
  await harness.keyboard.press('Backspace');
  await harness.keyboard.type('\n');
  await expect.poll(() => screen(harness)).toMatch(/Name\? Add\nHi Add!\n(?:Finished after .*\n)?\/ ❯$/);
});

declare global {
  interface Window {
    terminal: import('../../harness/terminal').OpenTerminal;
  }
}
