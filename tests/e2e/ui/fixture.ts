import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test as base, type BrowserContext, type Locator, type Page } from '@playwright/test';

export { expect };

export type Files = Record<string, string | Buffer>;

/** Collects everything a clean app doesn't do: complain, crash or call somebody else. */
export class Noise {
  readonly #found: string[] = [];
  readonly #allowed: RegExp[] = [];

  watch(context: BrowserContext, origin: string): void {
    context.on('console', (message) => {
      if (message.type() === 'error' || message.type() === 'warning') this.#found.push(`${message.type()}: ${message.text()}`);
    });
    context.on('weberror', (error) => this.#found.push(`uncaught: ${error.error().stack ?? error.error().message}`));
    context.on('request', (request) => {
      const { protocol, origin: asked } = new URL(request.url());
      if (/^(https?|wss?):$/.test(protocol) && asked !== origin) this.#found.push(`request to ${request.url()}`);
    });
  }

  /** For tests that provoke something on purpose. */
  allow(pattern: RegExp): void {
    this.#allowed.push(pattern);
  }

  get unexpected(): string[] {
    return this.#found.filter((line) => !this.#allowed.some((pattern) => pattern.test(line)));
  }
}

/** The app as somebody at the screen knows it: names and roles, no internals. */
export class Ide {
  readonly page: Page;
  readonly tree: Locator;
  readonly status: Locator;
  readonly panel: Locator;
  readonly side: Locator;
  readonly toasts: Locator;

  constructor(page: Page) {
    this.page = page;
    this.tree = page.getByRole('tree', { name: 'Files' });
    this.status = page.getByRole('contentinfo', { name: 'Status' });
    this.panel = page.getByRole('region', { name: 'Bottom panel' });
    this.side = page.getByRole('complementary', { name: 'Side bar' });
    this.toasts = page.getByRole('region', { name: 'Notifications' });
  }

  async start(): Promise<void> {
    await this.page.goto('./');
    await expect(this.page.getByRole('heading', { level: 1 })).toBeVisible();
  }

  /** Clicks a template on the start page and waits for the workspace. */
  async template(name: 'HTML, CSS and JavaScript' | 'JavaScript' | 'TypeScript' | 'Python' | 'SQL' | 'Empty project'): Promise<void> {
    await this.start();
    const templates = this.page.getByRole('region', { name: 'Start from a template' });
    await templates.getByRole('button').filter({ has: this.page.getByText(name, { exact: true }) }).click();
    await expect(this.tree).toBeVisible();
    if (name !== 'Empty project') await this.editorReady();
  }

  /** A project with exactly these files, opened the way somebody opens a folder. */
  async folder(files: Files, name = 'sample'): Promise<void> {
    await this.start();
    const chooser = this.page.waitForEvent('filechooser');
    await this.page.getByRole('button', { name: 'Open a folder' }).click();
    await (await chooser).setFiles(writeFolder(files, name));
    await expect(this.tree).toBeVisible();
  }

  /* ------------------------------------------------------------ Files ---- */

  row(name: string): Locator {
    return this.tree.getByRole('treeitem', { name, exact: true });
  }

  /** Opens a file for good, with a double click. */
  async openFile(name: string): Promise<void> {
    await this.row(name).dblclick();
    await expect(this.tab(name)).toHaveAttribute('aria-selected', 'true');
    await this.editorReady();
  }

  /* ----------------------------------------------------------- Editor ---- */

  tab(name: string, group = 0): Locator {
    return this.page.getByRole('tablist', { name: 'Open files' }).nth(group).getByRole('tab', { name: new RegExp(`^${escape(name)}`) });
  }

  editor(group = 0): Locator {
    return this.page.locator('.monaco-editor[role="code"], main .monaco-editor').nth(group);
  }

  async editorReady(group = 0): Promise<void> {
    await expect(this.editor(group).locator('.view-line').first()).toBeVisible({ timeout: 30_000 });
  }

  /** The lines on screen from top to bottom. */
  async lines(group = 0): Promise<string[]> {
    return this.editor(group)
      .locator('.view-line')
      .evaluateAll((lines) =>
        lines
          .map((line) => ({ top: parseFloat((line as HTMLElement).style.top), text: line.textContent!.replaceAll('\u00a0', ' ') }))
          .sort((a, b) => a.top - b.top)
          .map((line) => line.text),
      );
  }

  /** Colour of the first place where this text stands, such as "rgb(253, 226, 14)". */
  async colorOf(text: string, group = 0): Promise<string | null> {
    return this.editor(group)
      .locator('.view-line')
      .evaluateAll((lines, wanted) => {
        for (const line of lines) {
          const at = line.textContent!.replaceAll('\u00a0', ' ').indexOf(wanted);
          if (at < 0) continue;
          let seen = 0;
          for (const token of line.querySelectorAll('span > span')) {
            seen += token.textContent!.length;
            if (seen > at) return getComputedStyle(token).color;
          }
        }
        return null;
      }, text);
  }

  async expectText(text: string | RegExp, group = 0): Promise<void> {
    const wanted = expect.poll(async () => (await this.lines(group)).join('\n'));
    await (typeof text === 'string' ? wanted.toContain(text) : wanted.toMatch(text));
  }

  async expectNoText(text: string, group = 0): Promise<void> {
    await expect.poll(async () => (await this.lines(group)).join('\n')).not.toContain(text);
  }

  /** Puts the cursor at the very end and types. Brackets and quotes close themselves. */
  async typeAtEnd(text: string, group = 0): Promise<void> {
    await this.focusEditor(group);
    await this.page.keyboard.press('Control+End');
    await this.page.keyboard.type(text);
  }

  async focusEditor(group = 0): Promise<void> {
    await this.editor(group).click({ position: { x: 160, y: 60 } });
  }

  /** Typing goes to this editor. */
  async expectCursorIn(group: number): Promise<void> {
    await expect(this.editor(group).getByRole('textbox')).toBeFocused();
  }

  async goToLine(line: number): Promise<void> {
    await this.page.keyboard.press('Control+G');
    await this.page.keyboard.type(String(line));
    await this.page.keyboard.press('Enter');
    await expect(this.status).toContainText(`Line ${line}, column 1`);
  }

  async saved(): Promise<void> {
    await expect(this.status.getByText('Saved', { exact: true })).toBeVisible();
  }

  /** Open files and cursors are stored a moment later, and nothing on screen says when. */
  async workspaceStored(contains: string): Promise<void> {
    const read = (): Promise<string> =>
      this.page.evaluate(
        () =>
          new Promise<string>((resolve, reject) => {
            const request = indexedDB.open('duckcode');
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
              const rows = request.result.transaction('workspaces').objectStore('workspaces').getAll();
              rows.onsuccess = () => {
                request.result.close();
                resolve(JSON.stringify(rows.result));
              };
            };
          }),
      );
    await expect.poll(read).toContain(contains);
  }

  /* --------------------------------------------------------- Commands ---- */

  /** Opens a menu of the title bar and picks an entry. */
  async menu(name: string, entry: string): Promise<void> {
    await this.page.getByRole('menubar').getByRole('menuitem', { name, exact: true }).click();
    await this.page.getByRole('menu', { name, exact: true }).getByText(entry, { exact: true }).click();
  }

  /** Runs a command by its name from the palette. */
  async command(title: string): Promise<void> {
    await this.page.keyboard.press('F1');
    await this.page.getByRole('combobox').fill(`>${title}`);
    await this.page.getByRole('option').filter({ hasText: title }).first().click();
  }

  dialog(name: string | RegExp): Locator {
    return this.page.getByRole('dialog', { name }).or(this.page.getByRole('alertdialog', { name }));
  }
}

export const test = base.extend<{ noise: Noise; ide: Ide }>({
  noise: [
    async ({ context, baseURL }, use) => {
      const noise = new Noise();
      noise.watch(context, baseURL!);
      await use(noise);
      expect(noise.unexpected, 'errors, warnings and foreign requests').toEqual([]);
    },
    { auto: true },
  ],
  ide: async ({ page }, use) => use(new Ide(page)),
});

/**
 * Writes files to a new folder and returns its path. A short one: browsers on
 * Windows can't read below paths of 260 characters.
 */
export function writeFolder(files: Files, name = 'sample'): string {
  const root = join(mkdtempSync(join(tmpdir(), 'duck-')), name);
  for (const [path, content] of Object.entries(files)) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  return root;
}

export function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
