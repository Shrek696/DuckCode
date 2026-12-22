import { expect, test } from './fixture';

const NOTES = { 'one.txt': 'first\n', 'two.txt': 'second\n', 'three.txt': 'third\n', 'four.txt': 'fourth\n' };

test('edits are saved by themselves and are there after a reload', async ({ ide, page }) => {
  await ide.template('JavaScript');
  await ide.typeAtEnd('// a note to keep');
  await expect(ide.status).toContainText('1 unsaved file');
  await ide.saved();
  await page.reload();
  await ide.editorReady();
  await ide.expectText('// a note to keep');
});

test('leaving right after typing loses nothing', async ({ ide, page }) => {
  await ide.template('JavaScript');
  await ide.typeAtEnd('// typed in a hurry');
  await page.reload();
  await ide.editorReady();
  await ide.expectText('// typed in a hurry');
});

test('without automatic saving, Ctrl+S writes the file and closing asks', async ({ ide, page }) => {
  await ide.template('JavaScript');
  await page.keyboard.press('Control+,');
  const settings = ide.dialog('Settings');
  await settings.getByRole('button', { name: 'Editor' }).click();
  await settings.getByRole('switch', { name: 'Save automatically' }).click();
  await page.keyboard.press('Escape');

  await ide.typeAtEnd('// kept');
  await expect(ide.status).toContainText('1 unsaved file');
  await page.keyboard.press('Control+S');
  await ide.saved();

  await page.keyboard.type(' and not kept');
  await expect(ide.status).toContainText('1 unsaved file');
  await page.keyboard.press('Alt+W');
  const question = ide.dialog('Save changes to main.js?');
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(ide.tab('main.js')).toBeVisible();

  await page.keyboard.press('Alt+W');
  await question.getByRole('button', { name: 'Don’t save' }).click();
  await expect(ide.tab('main.js')).toHaveCount(0);
  await ide.saved();
  await ide.openFile('main.js');
  await ide.expectText('// kept');
  await ide.expectNoText('and not kept');

  await ide.typeAtEnd(' after all');
  await page.keyboard.press('Alt+W');
  await question.getByRole('button', { name: 'Save', exact: true }).click();
  await ide.openFile('main.js');
  await ide.expectText('// kept after all');
});

test('undo and redo', async ({ ide, page }) => {
  await ide.folder({ 'one.txt': 'first\n' });
  await ide.openFile('one.txt');
  await ide.typeAtEnd('new words');
  await page.keyboard.press('Control+Z');
  await ide.expectNoText('new words');
  await page.keyboard.press('Control+Y');
  await ide.expectText('new words');
});

test('a single click shows a file for a moment, editing or a double click keeps it', async ({ ide, page }) => {
  await ide.folder(NOTES);
  await ide.row('one.txt').click();
  await ide.editorReady();
  await ide.row('two.txt').click();
  await expect(ide.tab('two.txt')).toBeVisible();
  await expect(ide.tab('one.txt')).toHaveCount(0);

  await ide.typeAtEnd('edited');
  await ide.row('three.txt').click();
  await expect(ide.tab('two.txt')).toBeVisible();
  await expect(ide.tab('three.txt')).toBeVisible();

  await ide.tab('three.txt').dblclick();
  await ide.row('four.txt').click();
  await expect(page.getByRole('tab', { name: /\.txt/ })).toHaveCount(3);
});

test('tabs close with the button, the middle button and the keyboard, and come back', async ({ ide, page }) => {
  await ide.folder(NOTES);
  for (const name of Object.keys(NOTES)) await ide.openFile(name);
  await ide.tab('one.txt').click({ button: 'middle' });
  await expect(ide.tab('one.txt')).toHaveCount(0);
  await ide.tab('two.txt').hover();
  await page.getByRole('button', { name: 'Close two.txt' }).click();
  await expect(ide.tab('two.txt')).toHaveCount(0);
  await expect(ide.tab('four.txt')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Alt+W');
  await expect(ide.tab('three.txt')).toHaveAttribute('aria-selected', 'true');

  await page.keyboard.press('Alt+Shift+W');
  await expect(ide.tab('four.txt')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Alt+Shift+W');
  await expect(ide.tab('two.txt')).toHaveAttribute('aria-selected', 'true');
  await ide.expectText('second');
});

test('tabs can be sorted by dragging, and the order survives a reload', async ({ ide, page }) => {
  await ide.folder(NOTES);
  for (const name of ['one.txt', 'two.txt', 'three.txt']) await ide.openFile(name);
  const tabs = page.getByRole('tab', { name: /\.txt/ });
  await expect(tabs).toHaveText([/one/, /two/, /three/]);
  await ide.tab('three.txt').dragTo(ide.tab('one.txt'), { targetPosition: { x: 5, y: 10 } });
  await expect(tabs).toHaveText([/three/, /one/, /two/]);
  await ide.workspaceStored('[{"path":"/three.txt"},{"path":"/one.txt"},{"path":"/two.txt"}]');
  await page.reload();
  await expect(tabs).toHaveText([/three/, /one/, /two/]);
  await expect(ide.tab('three.txt')).toHaveAttribute('aria-selected', 'true');
});

test('Alt+Page Down and Alt+Page Up walk through the tabs', async ({ ide, page }) => {
  await ide.folder(NOTES);
  for (const name of ['one.txt', 'two.txt', 'three.txt']) await ide.openFile(name);
  await page.keyboard.press('Alt+PageDown');
  await expect(ide.tab('one.txt')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Alt+PageUp');
  await expect(ide.tab('three.txt')).toHaveAttribute('aria-selected', 'true');
});

test('the editor splits up to three times, and typing goes to the new part', async ({ ide, page }) => {
  await ide.template('TypeScript');
  await ide.focusEditor();
  await page.keyboard.press('Control+Backslash');
  await ide.editorReady(1);
  await ide.expectCursorIn(1);
  await page.keyboard.type('/* right */');
  // The same file on both sides shows the same text at once.
  await ide.expectText('/* right */', 0);
  await ide.expectText('/* right */', 1);

  const parts = page.getByRole('tablist', { name: 'Open files' });
  await page.keyboard.press('Control+Backslash');
  await ide.editorReady(2);
  await expect(parts).toHaveCount(3);
  await page.keyboard.press('Control+Backslash');
  await expect(parts).toHaveCount(3);

  // Closing the last tab of a part closes the part.
  await page.keyboard.press('Alt+W');
  await expect(parts).toHaveCount(2);
  await ide.expectCursorIn(1);
  await page.keyboard.press('Alt+W');
  await expect(parts).toHaveCount(1);
  await ide.expectCursorIn(0);
});

test('a click on a tab leads straight to the code', async ({ ide, page }) => {
  await ide.folder(NOTES);
  await ide.openFile('one.txt');
  await ide.openFile('two.txt');
  await ide.tab('one.txt').click();
  await ide.expectCursorIn(0);
  await page.keyboard.type('typed ');
  await ide.expectText('typed first');
});

test('a file dragged to the right edge opens in a second part', async ({ ide, page }) => {
  await ide.folder(NOTES);
  await ide.openFile('one.txt');
  const box = (await ide.editor().boundingBox())!;
  await ide.row('two.txt').dragTo(ide.editor(), { targetPosition: { x: box.width - 30, y: 120 } });
  await expect(page.getByRole('tablist', { name: 'Open files' })).toHaveCount(2);
  await expect(ide.tab('two.txt', 1)).toHaveAttribute('aria-selected', 'true');
  await ide.expectText('second', 1);
  await ide.expectText('first', 0);
});

test('a second editor continues at the same place, and so does the next visit', async ({ ide, page }) => {
  await ide.folder({ 'long.txt': Array.from({ length: 300 }, (_, index) => `line ${index + 1}`).join('\n') });
  await ide.openFile('long.txt');
  await ide.focusEditor();
  await ide.goToLine(250);
  await ide.workspaceStored('"lineNumber":250');

  await page.keyboard.press('Control+Backslash');
  await ide.expectText('line 250', 1);
  await page.reload();
  await ide.expectText('line 250', 0);
  await ide.expectText('line 250', 1);
  await expect(ide.status).toContainText('Line 250');
});
