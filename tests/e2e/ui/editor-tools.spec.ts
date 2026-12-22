import { expect, test, type Ide } from './fixture';

const SHAPES = {
  'main.ts': "import { area, type Shape } from './shapes';\n\nconst shape: Shape = { width: 3, height: 4 };\nconsole.log(area(shape));\n",
  'shapes.ts':
    'export interface Shape {\n  width: number;\n  height: number;\n}\n\nexport function area(shape: Shape): number {\n  return shape.width * shape.height;\n}\n',
};

/** Puts the cursor into the first place where this text stands. */
async function clickOn(ide: Ide, text: string, group = 0): Promise<void> {
  const line = ide.editor(group).locator('.view-line').filter({ hasText: text }).first();
  const box = await line.evaluate((element, wanted) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let seen = 0;
    const at = element.textContent!.replaceAll('\u00a0', ' ').indexOf(wanted);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const length = node.textContent!.length;
      if (seen + length > at) {
        const range = document.createRange();
        range.setStart(node, at - seen);
        range.setEnd(node, at - seen + 1);
        const { right, top, height } = range.getBoundingClientRect();
        return { x: right, y: top + height / 2 };
      }
      seen += length;
    }
    return null;
  }, text);
  await ide.page.mouse.click(box!.x, box!.y);
}

test('find and replace in a file', async ({ ide, page }) => {
  await ide.folder({ 'pond.txt': 'a duck\na Duck\nanother duck\n' });
  await ide.openFile('pond.txt');
  await ide.focusEditor();
  await page.keyboard.press('Control+F');
  const find = page.getByRole('textbox', { name: 'Find', exact: true });
  await expect(find).toBeFocused();
  await page.keyboard.type('duck');
  await expect(page.locator('.find-widget')).toContainText('of 3');
  await page.keyboard.press('Alt+C');
  await expect(page.locator('.find-widget')).toContainText('of 2');
  await page.keyboard.press('Escape');

  await page.keyboard.press('Control+H');
  await page.getByRole('textbox', { name: 'Replace', exact: true }).fill('swan');
  await page.getByRole('button', { name: /^Replace All/ }).click();
  await ide.expectText('a swan\na Duck\nanother swan');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+Z');
  await ide.expectText('a duck\na Duck\nanother duck');
});

test('several cursors write at once', async ({ ide, page }) => {
  await ide.folder({ 'pond.txt': 'duck one\nduck two\nduck three\n' });
  await ide.openFile('pond.txt');
  await ide.focusEditor();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Control+D');
  await page.keyboard.press('Control+D');
  await page.keyboard.press('Control+D');
  await expect(ide.status).toContainText('3 cursors');
  await page.keyboard.type('swan');
  await ide.expectText('swan one\nswan two\nswan three');

  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Control+Alt+ArrowDown');
  await page.keyboard.press('Control+Alt+ArrowDown');
  await page.keyboard.type('- ');
  await ide.expectText('- swan one\n- swan two\n- swan three');
});

test('code folds and unfolds', async ({ ide }) => {
  await ide.folder(SHAPES);
  await ide.openFile('shapes.ts');
  await ide.command('Fold everything');
  await ide.expectNoText('width: number');
  await ide.command('Unfold everything');
  await ide.expectText('width: number');
});

test('F12 leads to the definition in another file, and Shift+F12 lists where it is used', async ({ ide, page }) => {
  await ide.folder(SHAPES);
  await ide.openFile('main.ts');
  await ide.expectText('console.log(area(shape))');
  await clickOn(ide, 'area(shape)');
  await page.keyboard.press('F12');
  await expect(ide.tab('shapes.ts')).toHaveAttribute('aria-selected', 'true');
  await expect(ide.status).toContainText('Line 6');
  await ide.expectCursorIn(0);

  await page.keyboard.press('Shift+F12');
  await expect(page.locator('.peekview-widget')).toBeVisible();
  await expect(page.locator('.peekview-widget')).toContainText('main.ts');
  await page.keyboard.press('Escape');
});

test('renaming a symbol changes every file, also the ones that are not open', async ({ ide, page }) => {
  await ide.folder(SHAPES);
  await ide.openFile('shapes.ts');
  await clickOn(ide, 'area(shape');
  const field = page.locator('.rename-input');
  // The language service needs a moment after the file has appeared.
  await expect(async () => {
    await page.keyboard.press('F2');
    await expect(field).toBeVisible({ timeout: 1000 });
  }).toPass();
  await field.fill('surface');
  await page.keyboard.press('Enter');
  await ide.expectText('export function surface(shape');
  await ide.saved();
  await ide.openFile('main.ts');
  await ide.expectText("import { surface, type Shape } from './shapes';");
  await ide.expectText('console.log(surface(shape));');
  await ide.saved();
  await page.reload();
  await ide.editorReady();
  await ide.expectText('console.log(surface(shape));');
});

test('completions know the types of other files, in every part of a split editor', async ({ ide, page }) => {
  await ide.folder(SHAPES);
  await ide.openFile('main.ts');
  await ide.typeAtEnd('\nshape.');
  const list = page.getByRole('listbox', { name: 'Suggest' });
  await expect(list.getByRole('listitem', { name: /^height/ })).toBeVisible();
  await expect(list.getByRole('listitem', { name: /^width/ })).toBeVisible();
  await page.keyboard.type('hei');
  await page.keyboard.press('Enter');
  await ide.expectText('shape.height');

  await page.keyboard.press('Control+Backslash');
  await ide.editorReady(1);
  await ide.typeAtEnd('\nshape.', 1);
  await expect(list.getByRole('listitem', { name: /^height/ })).toBeVisible();
  await page.keyboard.press('Escape');
});

test('Python, SQL and CSS offer completions', async ({ ide, page }) => {
  await ide.folder({ 'a.py': '\n', 'b.sql': '\n', 'c.css': '.box {\n  \n}\n' });
  const list = page.getByRole('listbox', { name: 'Suggest' });
  await ide.openFile('a.py');
  await ide.typeAtEnd('enume');
  await expect(list.getByRole('listitem', { name: /^enumerate/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await ide.openFile('b.sql');
  await ide.typeAtEnd('SEL');
  await expect(list.getByRole('listitem', { name: /^SELECT/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await ide.openFile('c.css');
  await ide.focusEditor();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  await page.keyboard.type('backgr');
  await expect(async () => {
    await page.keyboard.press('Control+Space');
    await expect(list.getByRole('listitem', { name: /^background-color/ })).toBeVisible({ timeout: 1000 });
  }).toPass();
  await page.keyboard.press('Escape');
});

test('type errors appear in the Problems panel, lead to their line and go away', async ({ ide, page }) => {
  await ide.folder({ ...SHAPES, 'broken.ts': "import { area } from './shapes';\n\narea({ width: 'three', height: 4 });\n" });
  await ide.openFile('main.ts');
  // The broken file isn't open, but it is part of the project.
  await expect(ide.status.getByRole('button', { name: /1.*0/ })).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press('Control+Shift+M');
  const problem = ide.panel.getByRole('button', { name: /Type 'string' is not assignable to type 'number'/ });
  await expect(problem).toBeVisible();
  await problem.click();
  await expect(ide.tab('broken.ts')).toHaveAttribute('aria-selected', 'true');
  await expect(ide.status).toContainText('Line 3');

  await page.keyboard.press('Control+End');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
  await page.keyboard.type('area({ width: 3, height: 4 });');
  await expect(ide.status).toContainText('No problems');
  await expect(ide.panel).toContainText('No problems found');
});

test('Python problems are found, and the quick fix removes an unused import', async ({ ide, page }) => {
  await ide.folder({ 'main.py': 'import os\n\nprint(undefined_name)\n' });
  await ide.openFile('main.py');
  await page.keyboard.press('Control+Shift+M');
  await expect(ide.panel).toContainText('undefined_name');
  await expect(ide.panel).toContainText(/os.*imported but unused/);
  await expect(ide.panel).toContainText('Ruff');
  await ide.focusEditor();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Control+.');
  await page.getByText(/^Remove unused import/).click();
  await ide.expectNoText('import os');
  await expect(ide.panel).not.toContainText('imported but unused');
});

const MESSY: { file: string; before: string; after: string }[] = [
  { file: 'a.html', before: '<div><p>one</p>\n<p>two</p></div>\n', after: '<div>\n  <p>one</p>\n  <p>two</p>\n</div>' },
  { file: 'a.css', before: '.box{margin:0;width:1px}\n', after: '.box {\n  margin: 0;\n  width: 1px;\n}' },
  { file: 'a.scss', before: '.box{.in{margin:0}}\n', after: '.box {\n  .in {\n    margin: 0;\n  }\n}' },
  { file: 'a.less', before: '.box{.in{margin:0}}\n', after: '.box {\n  .in {\n    margin: 0;\n  }\n}' },
  { file: 'a.js', before: 'const a={b:1}\n', after: 'const a = { b: 1 };' },
  { file: 'a.ts', before: 'export const a:number=1\n', after: 'export const a: number = 1;' },
  { file: 'a.tsx', before: 'export const a=<b   c="d"/>\n', after: 'export const a = <b c="d" />;' },
  { file: 'a.json', before: '{"a":1,\n"b":[1,2]}\n', after: '{ "a": 1, "b": [1, 2] }' },
  { file: 'a.jsonc', before: '// note\n{"a":1}\n', after: '// note\n{ "a": 1 }' },
  { file: 'a.md', before: '# Title\n* one\n* two\n', after: '# Title\n\n- one\n- two' },
  { file: 'a.yaml', before: 'a:   1\nb: [1,2]\n', after: 'a: 1\nb: [1, 2]' },
  { file: 'a.graphql', before: 'type A{b:String}\n', after: 'type A {\n  b: String\n}' },
  { file: 'a.sql', before: 'select a,b from c where d=1;\n', after: 'SELECT\n  a,\n  b\nFROM\n  c\nWHERE\n  d = 1;' },
  { file: 'a.py', before: 'def f( a,b ):\n    return a+b\n', after: 'def f(a, b):\n    return a + b' },
];

test('every formatter tidies its language', async ({ ide, page }) => {
  test.slow();
  await ide.folder(Object.fromEntries(MESSY.map(({ file, before }) => [file, before])));
  for (const { file, after } of MESSY) {
    await test.step(file, async () => {
      await ide.openFile(file);
      await page.keyboard.press('Shift+Alt+F');
      await ide.expectText(after);
    });
  }
});

test('formatting follows a .prettierrc, and code with errors stays as it is', async ({ ide, page }) => {
  await ide.folder({ '.prettierrc': '{ "semi": false, "tabWidth": 4 }', 'a.js': 'if(a){b()}\n', 'broken.js': 'const = {;\n' });
  await ide.openFile('a.js');
  await page.keyboard.press('Shift+Alt+F');
  await ide.expectText('if (a) {\n    b()\n}');
  await ide.openFile('broken.js');
  await page.keyboard.press('Shift+Alt+F');
  await expect(ide.toasts).toContainText('broken.js could not be formatted');
  await ide.expectText('const = {;');
});

test('Format when saving works with Ctrl+S', async ({ ide, page }) => {
  await ide.folder({ 'a.js': 'const a={b:1}\n' });
  await page.keyboard.press('Control+,');
  await ide.dialog('Settings').getByRole('button', { name: 'Editor' }).click();
  await ide.dialog('Settings').getByRole('switch', { name: 'Format when saving' }).click();
  await page.keyboard.press('Escape');
  await ide.openFile('a.js');
  await ide.typeAtEnd('a.b=2');
  await page.keyboard.press('Control+S');
  await ide.expectText('const a = { b: 1 };\na.b = 2;');
  await ide.saved();
});
