import { expect, test, writeFolder, type Ide } from './fixture';

const POND = {
  'readme.txt': 'read me\n',
  'src/app.txt': 'the app\n',
  'src/util/math.txt': 'the math\n',
  'docs/guide.txt': 'the guide\n',
};

/** The visible rows with their depth: "  app.txt" lies one folder down. */
async function rows(ide: Ide): Promise<string[]> {
  return ide.tree
    .getByRole('treeitem')
    .evaluateAll((items) => items.map((item) => '  '.repeat(Number(item.getAttribute('aria-level')) - 1) + item.textContent));
}

async function expectRows(ide: Ide, expected: string[]): Promise<void> {
  await expect.poll(() => rows(ide)).toEqual(expected);
}

/** Right click on a row, then an entry of its menu. */
async function rowMenu(ide: Ide, row: string, entry: string): Promise<void> {
  await ide.row(row).click({ button: 'right' });
  await ide.page.getByRole('menu', { name: 'File actions' }).getByText(entry, { exact: true }).click();
}

test('files and folders are created where the cursor is, also several levels at once', async ({ ide, page }) => {
  await ide.template('Empty project');
  await ide.tree.getByRole('button', { name: 'New file' }).click();
  await page.keyboard.type('main.js');
  await page.keyboard.press('Enter');
  await expect(ide.tab('main.js')).toHaveAttribute('aria-selected', 'true');
  await ide.editorReady();
  await ide.expectCursorIn(0);

  await ide.side.getByRole('button', { name: 'New folder' }).click();
  await page.keyboard.type('lib');
  await page.keyboard.press('Enter');
  await expect(ide.row('lib')).toHaveAttribute('aria-selected', 'true');

  await ide.side.getByRole('button', { name: 'New file' }).click();
  await page.keyboard.type('deep/down/below.js');
  await page.keyboard.press('Enter');
  await expectRows(ide, ['lib', '  deep', '    down', '      below.js', 'main.js']);
  await ide.saved();
  await page.reload();
  await expectRows(ide, ['lib', '  deep', '    down', '      below.js', 'main.js']);
});

test('Alt+N creates a file next to the selected one', async ({ ide, page }) => {
  await ide.folder(POND);
  await ide.openFile('readme.txt');
  await ide.row('docs').click();
  await page.keyboard.press('Alt+N');
  await page.keyboard.type('second.txt');
  await page.keyboard.press('Enter');
  await expectRows(ide, ['docs', '  guide.txt', '  second.txt', 'src', 'readme.txt']);
});

test('names that can’t be used are explained while typing', async ({ ide, page }) => {
  await ide.folder(POND);
  await rowMenu(ide, 'readme.txt', 'Rename');
  const field = page.getByRole('textbox', { name: 'New name for readme.txt' });
  await expect(field).toBeFocused();
  // The part before the dot is selected, so typing keeps the extension.
  await page.keyboard.type('notes');
  await expect(field).toHaveValue('notes.txt');
  await field.fill('src');
  await expect(page.getByRole('alert')).toContainText('src already exists here');
  await page.keyboard.press('Enter');
  await expect(field).toBeVisible();
  await field.fill('a/b');
  await expect(page.getByRole('alert')).toContainText('slash');
  await field.fill('..');
  await expect(page.getByRole('alert')).toContainText('reserved');
  await page.keyboard.press('Escape');
  await expect(ide.row('readme.txt')).toBeVisible();

  await ide.side.getByRole('button', { name: 'New file' }).click();
  await page.keyboard.type('readme.txt');
  await expect(page.getByRole('alert')).toContainText('already exists');
  await page.keyboard.press('Escape');
  await expect(ide.row('readme.txt')).toHaveCount(1);
});

test('renaming a folder takes open files along', async ({ ide, page }) => {
  await ide.folder(POND);
  await ide.row('src').click();
  await ide.openFile('app.txt');
  await ide.row('src').click({ button: 'right' });
  await page.getByRole('menu').getByText('Rename', { exact: true }).click();
  await page.keyboard.type('source');
  await page.keyboard.press('Enter');
  await expectRows(ide, ['docs', 'source', '  util', '  app.txt', 'readme.txt']);
  await expect(page.getByRole('navigation', { name: 'Path' })).toHaveText(/source.*app\.txt/);
  await ide.typeAtEnd('still mine');
  await ide.saved();
  await page.reload();
  await ide.editorReady();
  await ide.expectText('still mine');
});

test('dragging moves files, and holding Ctrl copies them', async ({ ide, page }) => {
  await ide.folder(POND);
  await ide.row('readme.txt').dragTo(ide.row('docs'));
  await expectRows(ide, ['docs', '  guide.txt', '  readme.txt', 'src']);
  await ide.row('guide.txt').hover();
  await page.keyboard.down('Control');
  await page.mouse.down();
  await ide.row('src').hover();
  await ide.row('src').hover();
  await page.mouse.up();
  await page.keyboard.up('Control');
  await expectRows(ide, ['docs', '  guide.txt', '  readme.txt', 'src', '  util', '  app.txt', '  guide.txt']);
  // To the empty space below: back to the top.
  await ide.row('readme.txt').dragTo(ide.tree, { targetPosition: { x: 100, y: 400 } });
  await expectRows(ide, ['docs', '  guide.txt', 'src', '  util', '  app.txt', '  guide.txt', 'readme.txt']);
});

test('cut, copy and paste with the keyboard, and duplicate', async ({ ide, page }) => {
  await ide.folder(POND);
  await ide.row('readme.txt').click();
  await page.keyboard.press('Control+X');
  await ide.row('docs').click();
  await page.keyboard.press('Control+V');
  await expectRows(ide, ['docs', '  guide.txt', '  readme.txt', 'src']);

  await ide.row('guide.txt').click();
  await page.keyboard.press('Control+C');
  await page.keyboard.press('Control+V');
  await expectRows(ide, ['docs', '  guide copy.txt', '  guide.txt', '  readme.txt', 'src']);
  await rowMenu(ide, 'src', 'Duplicate');
  await expectRows(ide, ['docs', '  guide copy.txt', '  guide.txt', '  readme.txt', 'src', 'src copy']);
  await ide.row('src copy').click();
  await expectRows(ide, [
    'docs', '  guide copy.txt', '  guide.txt', '  readme.txt', 'src', 'src copy', '  util', '  app.txt',
  ]);
});

test('moving onto an existing name asks, and the replaced file can be brought back', async ({ ide, page }) => {
  await ide.folder({ 'a.txt': 'outer\n', 'box/a.txt': 'inner\n' });
  await ide.row('a.txt').dragTo(ide.row('box'));
  const question = ide.dialog('Replace a.txt?');
  await question.getByRole('button', { name: 'Keep both' }).click();
  await expectRows(ide, ['box', '  a copy.txt', '  a.txt']);
  await page.keyboard.press('Control+Shift+E');

  await ide.row('a copy.txt').click();
  await rowMenu(ide, 'a copy.txt', 'Rename');
  await page.keyboard.type('b');
  await page.keyboard.press('Enter');
  await ide.row('b.txt').dragTo(ide.tree, { targetPosition: { x: 100, y: 400 } });
  await expectRows(ide, ['box', '  a.txt', 'b.txt']);
});

test('deleting asks first, can be undone at once and later from the bin', async ({ ide, page }) => {
  await ide.folder(POND);
  await ide.row('src').click();
  await page.keyboard.press('Delete');
  const question = ide.dialog('Delete src?');
  await expect(question).toContainText('The folder holds 2 files');
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(ide.row('src')).toBeVisible();

  await page.keyboard.press('Delete');
  await question.getByRole('button', { name: 'Delete' }).click();
  await expect(ide.row('src')).toHaveCount(0);
  await ide.toasts.getByRole('button', { name: 'Undo' }).click();
  await expect(ide.row('src')).toBeVisible();

  await ide.openFile('readme.txt');
  await rowMenu(ide, 'readme.txt', 'Delete');
  await page.keyboard.press('Enter');
  await expect(ide.row('readme.txt')).toHaveCount(0);
  await expect(ide.tab('readme.txt')).toHaveCount(0);
  await ide.saved();
  await page.reload();
  await expect(ide.row('docs')).toBeVisible();
  await expect(ide.row('readme.txt')).toHaveCount(0);

  await ide.menu('File', 'Deleted files and backups');
  const recovery = ide.dialog('Deleted files and backups');
  await recovery.getByRole('listitem').filter({ hasText: 'readme.txt' }).getByRole('button', { name: 'Restore' }).click();
  await expect(ide.row('readme.txt')).toBeVisible();
  await ide.editorReady();
  await ide.expectText('read me');
});

test('several files are selected with Shift and Ctrl and handled together', async ({ ide, page }) => {
  await ide.folder({ 'a.txt': '', 'b.txt': '', 'c.txt': '', 'd.txt': '', 'box/x.txt': '' });
  await ide.row('a.txt').click();
  await ide.row('c.txt').click({ modifiers: ['Shift'] });
  await expect(ide.tree.getByRole('treeitem', { selected: true })).toHaveCount(3);
  await ide.row('b.txt').click({ modifiers: ['Control'] });
  await expect(ide.tree.getByRole('treeitem', { selected: true })).toHaveCount(2);
  await ide.row('a.txt').dragTo(ide.row('box'));
  await expectRows(ide, ['box', '  a.txt', '  c.txt', '  x.txt', 'b.txt', 'd.txt']);
  await page.keyboard.press('Control+Shift+E');
  await ide.row('b.txt').click();
  await ide.row('d.txt').click({ modifiers: ['Shift'] });
  await page.keyboard.press('Delete');
  await ide.dialog('Delete 2 items?').getByRole('button', { name: 'Delete' }).click();
  await expectRows(ide, ['box', '  a.txt', '  c.txt', '  x.txt']);
});

test('the tree works with the keyboard alone', async ({ ide, page }) => {
  await ide.folder(POND);
  await ide.tree.focus();
  await page.keyboard.press('Home');
  await expect(ide.row('docs')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(ide.row('docs')).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(ide.row('guide.txt')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(ide.row('docs')).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.type('rea');
  await expect(ide.row('readme.txt')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await ide.editorReady();
  await ide.expectCursorIn(0);
  await ide.expectText('read me');
});

test('files and folders can be brought in later', async ({ ide, page }) => {
  await ide.template('Empty project');
  const chooser = page.waitForEvent('filechooser');
  await ide.side.getByRole('button', { name: 'Import files' }).click();
  await (await chooser).setFiles([
    { name: 'one.txt', mimeType: 'text/plain', buffer: Buffer.from('one') },
    { name: 'picture.png', mimeType: 'image/png', buffer: PIXEL },
  ]);
  await expect(ide.toasts).toContainText('Imported 2 files');
  await expectRows(ide, ['one.txt', 'picture.png']);

  const folder = page.waitForEvent('filechooser');
  await ide.menu('File', 'Import a folder');
  await (await folder).setFiles(writeFolder({ 'a/b/deep.txt': 'deep\n', 'top.txt': 'top\n' }, 'box'));
  await expectRows(ide, ['box', '  a', '  top.txt', 'one.txt', 'picture.png']);
  await ide.openFile('picture.png');
  await expect(page.getByRole('img', { name: 'picture.png' })).toBeVisible();
  await expect(page.getByRole('main')).toContainText('1 by 1 pixels');
});

test('files that can’t be read are left out with a word', async ({ ide, page }) => {
  await page.addInitScript(() => {
    const read = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = function (this: File) {
      return this.name === 'locked.txt' ? Promise.reject(new DOMException('', 'NotReadableError')) : read.call(this);
    };
  });
  await ide.folder({ 'open.txt': 'open\n', 'locked.txt': 'locked\n' });
  await expectRows(ide, ['open.txt']);
  await expect(ide.toasts).toContainText('locked.txt was left out');
});

test('importing over existing files keeps a backup of the project', async ({ ide, page }) => {
  await ide.folder({ 'a.txt': 'old words\n' });
  const chooser = page.waitForEvent('filechooser');
  await ide.side.getByRole('button', { name: 'Import files' }).click();
  await (await chooser).setFiles([{ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('new words') }]);
  await ide.dialog('Replace a.txt?').getByRole('button', { name: 'Replace' }).click();
  await ide.editorReady();
  await ide.expectText('new words');

  await ide.menu('File', 'Deleted files and backups');
  const recovery = ide.dialog('Deleted files and backups');
  await recovery.getByText('Backups', { exact: true }).click();
  await recovery.getByRole('listitem').filter({ hasText: 'Before importing files' }).getByRole('button', { name: 'Restore' }).click();
  await ide.dialog(/^Go back to/).getByRole('button', { name: 'Restore backup' }).click();
  await expect(ide.toasts).toContainText('Restored');
  await page.keyboard.press('Escape');
  await ide.expectText('old words');
});

test('a backup made by hand brings back changed, deleted and added files', async ({ ide, page }) => {
  await ide.folder({ 'keep.txt': 'as it was\n', 'gone.txt': 'soon gone\n' });
  await ide.menu('File', 'Deleted files and backups');
  const recovery = ide.dialog('Deleted files and backups');
  await recovery.getByText('Backups', { exact: true }).click();
  await recovery.getByRole('button', { name: 'Back up now' }).click();
  await ide.dialog('Back up the project').getByRole('textbox', { name: 'Name' }).fill('Good state');
  await page.keyboard.press('Enter');
  await expect(recovery.getByRole('listitem').filter({ hasText: 'Good state' })).toContainText('2 files');
  await page.keyboard.press('Escape');

  await ide.openFile('keep.txt');
  await ide.typeAtEnd('changed since');
  await ide.saved();
  await ide.row('gone.txt').click();
  await page.keyboard.press('Delete');
  await page.keyboard.press('Enter');
  await ide.side.getByRole('button', { name: 'New file' }).click();
  await page.keyboard.type('later.txt');
  await page.keyboard.press('Enter');
  await expectRows(ide, ['keep.txt', 'later.txt']);

  await ide.menu('File', 'Deleted files and backups');
  await recovery.getByText('Backups', { exact: true }).click();
  await recovery.getByRole('listitem').filter({ hasText: 'Good state' }).getByRole('button', { name: 'Restore' }).click();
  await page.keyboard.press('Enter');
  await expect(ide.toasts).toContainText('Restored “Good state”');
  await page.keyboard.press('Escape');
  await expectRows(ide, ['gone.txt', 'keep.txt']);
  await ide.openFile('keep.txt');
  await ide.expectText('as it was');
  await ide.expectNoText('changed since');
});

/** A PNG with a single pixel. */
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
