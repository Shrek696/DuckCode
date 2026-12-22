import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test, type Files, type Ide } from './fixture';

const THEMES = ['duck-dark', 'midnight', 'high-contrast', 'light'] as const;
type ThemeId = (typeof THEMES)[number];

const FILES: Files = {
  'index.html': '<!doctype html>\n<html lang="en">\n  <head><title>Pond</title></head>\n  <body><h1>Pond</h1></body>\n</html>\n',
  'main.js': 'const ducks = ["Ada", "Bo"];\nfor (const duck of ducks) console.log(duck);\nconsole.error("One duck is missing");\n',
  'broken.ts': 'const count: number = "three";\nconst unused = ;\n',
  'query.sql':
    "CREATE TABLE ducks (id INTEGER PRIMARY KEY, name TEXT, weight REAL);\nINSERT INTO ducks (name, weight) VALUES ('Ada', 1.2), ('Bo', NULL);\nSELECT * FROM ducks;\n",
  'docs/notes.md': '# Notes\n\nDucks float.\n',
};

/** Starts with a theme, and without motion so that nothing is measured half faded in. */
async function useTheme(page: Page, theme: ThemeId): Promise<void> {
  await page.addInitScript((id) => {
    if (window !== window.top) return;
    if (!localStorage.getItem('duckcode:settings')) {
      localStorage.setItem('duckcode:settings', JSON.stringify({ theme: id, motion: 'reduced' }));
    }
  }, theme);
}

/** Everything axe calls serious or critical, in a form that says where to look. */
async function check(page: Page, place: string, theme: ThemeId): Promise<void> {
  // The page inside the preview belongs to the user.
  const builder = new AxeBuilder({ page }).exclude('iframe');
  if (theme === 'high-contrast') builder.options({ rules: { 'color-contrast-enhanced': { enabled: true } } });
  const { violations } = await builder.analyze();
  const found = violations
    .filter(({ impact }) => impact === 'serious' || impact === 'critical')
    .flatMap(({ id, nodes }) =>
      nodes.map(({ target, any, all, none }) => `${id}: ${target.join(' ')} | ${[...any, ...all, ...none][0]?.message ?? ''}`),
    );
  expect.soft([...new Set(found)], `${place}, ${theme}`).toEqual([]);
}

async function closeDialog(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
}

async function openWorkspace(ide: Ide): Promise<void> {
  await ide.folder(FILES);
  await ide.openFile('main.js');
}

for (const theme of THEMES) {
  test.describe(`axe in ${theme}`, () => {
    test.beforeEach(({ page }) => useTheme(page, theme));

    test('the start page and its dialogs', async ({ page, ide }) => {
      await ide.start();
      await check(page, 'start page', theme);

      await page.getByRole('button', { name: 'New project' }).click();
      await expect(ide.dialog('New project')).toBeVisible();
      await check(page, 'new project', theme);
      await closeDialog(page);

      await page.getByRole('button', { name: 'Import from GitHub' }).click();
      await expect(ide.dialog(/GitHub/)).toBeVisible();
      await check(page, 'import from GitHub', theme);
      await closeDialog(page);

      const about = page.getByRole('navigation', { name: 'About DuckCode' });
      for (const [button, title] of [['Shortcuts', 'Keyboard shortcuts'], ['Privacy', /privacy/i]] as const) {
        await about.getByRole('button', { name: button }).click();
        await expect(ide.dialog(title)).toBeVisible();
        await check(page, button, theme);
        await closeDialog(page);
      }
    });

    test('the settings', async ({ page, ide }) => {
      await ide.start();
      await page.getByRole('button', { name: 'Settings' }).click();
      const settings = ide.dialog('Settings');
      for (const section of ['Appearance', 'Editor', 'Terminal and preview', 'Your data']) {
        await settings.getByRole('button', { name: section, exact: true }).click();
        await check(page, `settings, ${section}`, theme);
      }
      await settings.getByRole('button', { name: 'Reset settings' }).click();
      await expect(ide.dialog('Reset all settings?')).toBeVisible();
      await check(page, 'a question', theme);
    });

    test('the workspace and its menus', async ({ page, ide }) => {
      await openWorkspace(ide);
      await check(page, 'workspace', theme);

      for (const name of ['File', 'Edit', 'View', 'Run', 'Help']) {
        await page.getByRole('menubar').getByRole('menuitem', { name, exact: true }).click();
        await expect(page.getByRole('menu', { name, exact: true })).toBeVisible();
        await page.keyboard.press('ArrowDown');
        await check(page, `menu ${name}`, theme);
        await page.keyboard.press('Escape');
      }
      await ide.row('main.js').click({ button: 'right' });
      await expect(page.getByRole('menu')).toBeVisible();
      await check(page, 'menu of a file', theme);
      await page.keyboard.press('Escape');
      await ide.tab('main.js').click({ button: 'right' });
      await expect(page.getByRole('menu')).toBeVisible();
      await check(page, 'menu of a tab', theme);
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: /^What Run starts/ }).click();
      await expect(page.getByRole('menu')).toBeVisible();
      await check(page, 'menu of the Run target', theme);
      await page.keyboard.press('Escape');

      await page.keyboard.press('F1');
      await expect(page.getByRole('combobox')).toBeFocused();
      await check(page, 'palette with commands', theme);
      await page.getByRole('combobox').fill('');
      await check(page, 'palette with files', theme);
      await page.getByRole('combobox').fill('no such thing');
      await check(page, 'palette without a match', theme);
      await closeDialog(page);

      await ide.menu('File', 'Project settings');
      await expect(ide.dialog('Project settings')).toBeVisible();
      await check(page, 'project settings', theme);
      await closeDialog(page);
    });

    test('the side bar', async ({ page, ide }) => {
      await openWorkspace(ide);
      const views = page.getByRole('navigation', { name: 'Side bar views' });

      await ide.row('main.js').click();
      await page.keyboard.press('F2');
      await page.getByRole('textbox', { name: 'New name for main.js' }).fill('index.html');
      await expect(ide.side.getByRole('alert')).toBeVisible();
      await check(page, 'a name that is taken', theme);
      await page.keyboard.press('Escape');

      await views.getByRole('button', { name: 'Search' }).click();
      await ide.side.getByRole('button', { name: 'Replace', exact: true }).click();
      await ide.side.getByRole('button', { name: 'Choose files' }).click();
      await ide.side.getByRole('textbox', { name: 'Search in all files' }).fill('duck');
      await expect(ide.side.getByRole('status')).toContainText('in 3 files');
      await check(page, 'search', theme);

      await views.getByRole('button', { name: 'Projects' }).click();
      await check(page, 'projects', theme);

      await views.getByRole('button', { name: 'Languages' }).click();
      await ide.side.getByRole('button', { name: 'What it can and can’t do' }).first().click();
      await check(page, 'languages', theme);

      await views.getByRole('button', { name: 'Import from GitHub' }).click();
      await check(page, 'GitHub', theme);
    });

    test('the bottom panel', async ({ page, ide }) => {
      await openWorkspace(ide);
      const panels = ide.panel.getByRole('tablist', { name: 'Panels' });
      await page.getByRole('button', { name: 'Run main.js' }).click();
      await panels.getByRole('tab', { name: 'Output' }).click();
      await expect(ide.panel.getByText('One duck is missing')).toBeVisible({ timeout: 30_000 });
      await expect(ide.panel.getByText(/^Finished/)).toBeVisible();
      await check(page, 'output', theme);

      await panels.getByRole('tab', { name: 'Terminal' }).click();
      await expect(ide.panel.locator('.xterm')).toBeVisible();
      await check(page, 'terminal', theme);

      await ide.openFile('broken.ts');
      await panels.getByRole('tab', { name: 'Problems' }).click();
      await expect(ide.panel.getByText(/not assignable/)).toBeVisible({ timeout: 30_000 });
      await check(page, 'problems', theme);

      await ide.openFile('query.sql');
      await panels.getByRole('tab', { name: 'SQL results' }).click();
      await check(page, 'SQL results before a run', theme);
      await page.getByRole('button', { name: 'Run query.sql' }).click();
      await panels.getByRole('tab', { name: 'SQL results' }).click();
      await expect(ide.panel.getByRole('cell', { name: 'Ada' })).toBeVisible({ timeout: 30_000 });
      await check(page, 'SQL results', theme);
    });

    test('files, the bin, backups and notifications', async ({ page, ide }) => {
      await openWorkspace(ide);
      await page.keyboard.press('Control+\\');
      await expect(page.getByRole('tablist', { name: 'Open files' })).toHaveCount(2);
      await check(page, 'two editors', theme);

      await ide.row('query.sql').click();
      await page.keyboard.press('Delete');
      await expect(page.getByRole('alertdialog')).toBeVisible();
      await check(page, 'delete a file', theme);
      await page.getByRole('alertdialog').getByRole('button', { name: /Delete/ }).click();
      await expect(ide.toasts.getByText(/query\.sql/)).toBeVisible();
      await check(page, 'a notification', theme);

      await ide.menu('File', 'Deleted files and backups');
      const recovery = ide.dialog('Deleted files and backups');
      await expect(recovery.getByText('query.sql')).toBeVisible();
      await check(page, 'the bin', theme);
      await recovery.getByText('Backups', { exact: true }).click();
      await check(page, 'no backups', theme);
      await closeDialog(page);

      await ide.command('Close all files');
      await expect(page.getByText('No file is open')).toBeVisible();
      await check(page, 'no open file', theme);
    });

    test('an empty project', async ({ page, ide }) => {
      await ide.template('Empty project');
      await check(page, 'empty project', theme);
    });
  });
}
