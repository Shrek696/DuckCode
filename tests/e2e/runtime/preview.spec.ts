import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, PNG, test } from '../../harness/preview-fixture';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const template = Object.fromEntries(
  readdirSync(`${root}src/templates/files/web`).map((name) => [
    `/${name}`,
    readFileSync(`${root}src/templates/files/web/${name}`, 'utf8'),
  ]),
);
const problems = (events: { type: string }[]) => events.filter(({ type }) => type === 'error' || type === 'missing' || type === 'blocked');

test('shows the page people see first', async ({ preview }) => {
  const events = await preview.open(template);
  expect(problems(events)).toEqual([]);
  await expect(preview.content.locator('h1')).toHaveText('Palette');
  await expect(preview.content.locator('.swatch')).toHaveCount(5);
  await expect(preview.content.locator('h1')).toHaveCSS('letter-spacing', /^-\d/);
  await preview.content.locator('.swatch').first().click();
  await expect(preview.content.locator('#message')).toHaveText(/^(Copied|Selected) #/);
  expect((await preview.logs(2))[0]).toBe('Palette is ready');
  const line = template['/script.js']!.split('\n').findIndex((text) => text.includes('Palette is ready')) + 1;
  expect((await preview.next('console')).location).toEqual({ path: '/script.js', line, column: expect.any(Number) as unknown });
  expect(await preview.state()).toBe('ready');
});

test('loads files of every kind from anywhere in the project', async ({ preview }) => {
  const font = [...readFileSync(`${root}node_modules/@fontsource/commit-mono/files/commit-mono-latin-400-normal.woff2`)];
  const events = await preview.open(
    {
      '/pages/index.html': `<!doctype html>
        <html><head>
          <link rel="stylesheet" href="../css/main.css">
          <style>@import url(/css/extra.css); #inline { background: url("../img/my pic.png") }</style>
        </head><body>
          <img id="a" src="../img/my%20pic.png"><img id="b" src="/img/my pic.png?v=2">
          <img id="c" srcset="../img/logo.svg 1x, /img/logo.svg 2x"><img id="d" src='../img/logo.svg'>
          <picture><source srcset="../img/dot.png"><img id="e" src="gone.png"></picture>
          <p id="inline"></p><p id="styled" style="background-image: url('../img/dot.png')"></p><p id="text">text</p>
          <svg width="20" height="20"><use id="use" href="../img/icons.svg#dot"></use></svg>
          <script src="../js/classic.js"></script>
          <script type="module" src="/js/main.js"></script>
        </body></html>`,
      '/css/main.css': `@import "parts/base.css";
        @font-face { font-family: Test; src: url('../fonts/test.woff2') format('woff2') }
        #text { font-family: Test; background: url(../img/dot.png) }`,
      '/css/parts/base.css': 'body { color: rgb(1, 2, 3); background: url(../../img/dot.png) } /* url(nope.png) */',
      '/css/extra.css': '#text { font-size: 33px }',
      '/fonts/test.woff2': font,
      '/img/my pic.png': PNG,
      '/img/dot.png': PNG,
      '/img/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="7" height="7"><rect width="7" height="7"/></svg>',
      '/img/icons.svg': '<svg xmlns="http://www.w3.org/2000/svg"><symbol id="dot" viewBox="0 0 9 9"><circle r="4"/></symbol></svg>',
      '/js/classic.js': 'var fromClassic = "global";',
      '/js/main.js': `
        import { name } from './lib/names.js';
        import data from '../data/list.json' with { type: 'json' };
        import * as cycle from './lib/cycle.js';
        const late = await import('./lib/late.js');
        console.log(name, data.length, cycle.read(), late.default, fromClassic, import.meta.url, new URL('x.png', import.meta.url).pathname);
        const loaded = [...document.images].map((image) => image.naturalWidth > 0);
        await document.fonts.load('16px Test');
        console.log(loaded.join(' '), [...document.fonts].map((font) => font.status).join());
      `,
      '/js/lib/names.js': `export const name = 'names';`,
      '/js/lib/cycle.js': `import { name } from './back.js'; export const own = 'own'; export const read = () => name();`,
      '/js/lib/back.js': `import { own } from './cycle.js'; export const name = () => own;`,
      '/js/lib/late.js': `export default 'late';`,
      '/data/list.json': '[1, 2, 3]',
    },
    '/pages/index.html',
  );
  expect(problems(events)).toEqual([]);
  expect(await preview.logs(2)).toEqual([
    'names 3 own late global https://preview.invalid/js/main.js /js/x.png',
    'true true true true true loaded',
  ]);
  const { content } = preview;
  await expect(content.locator('body')).toHaveCSS('color', 'rgb(1, 2, 3)');
  await expect(content.locator('#text')).toHaveCSS('font-size', '33px');
  for (const id of ['#text', '#inline', '#styled', 'body']) await expect(content.locator(id)).toHaveCSS('background-image', /^url\("blob:/);
  expect(await content.locator('#a').evaluate((image: HTMLImageElement) => [image.src, image.getAttribute('src')])).toEqual([
    'https://preview.invalid/img/my%20pic.png', '../img/my%20pic.png',
  ]);
});

test('translates TypeScript and JSX', async ({ preview }) => {
  await preview.open({
    '/index.html': '<!doctype html><div id="app"></div><script type="module" src="src/main.tsx"></script>',
    '/src/main.tsx': `import { greet, type Name } from './greet';
      const h = (tag: string, _: unknown, ...children: string[]) => Object.assign(document.createElement(tag), { textContent: children.join('') });
      /** @jsx h */
      interface Unused { a: string }

      const name: Name = 'Ada';
      document.querySelector('#app')!.append(<b>{greet(name)}</b> as unknown as Node);
      console.log('here');
      throw new Error('typed');`,
    '/src/greet.ts': `export type Name = string;\nexport enum Tone { Kind = 1 }\nexport const greet = (name: Name): string => \`Hello \${name} \${Tone[1]}\`;`,
  });
  await expect(preview.content.locator('#app b')).toHaveText('Hello Ada Kind');
  expect(await preview.next('console')).toMatchObject({ text: 'here', location: { path: '/src/main.tsx', line: 8 } });
  expect(await preview.next('error')).toMatchObject({ message: 'Error: typed', location: { path: '/src/main.tsx', line: 9 } });
});

test('reports errors where they happen', async ({ preview }) => {
  await preview.open({
    '/index.html': `<!doctype html>
<button onclick="missing()">one</button>
<button id="two" onclick="
  const fine = 1;
  alsoMissing(fine)
">two</button>
<script>
  setTimeout(() => {
    null.inline;
  }, 0);
</script>
<script src="js/app.js"></script>
<script type="module">
  import { fail } from './js/mod.js';
  setTimeout(fail, 20);
</script>`,
    '/js/app.js': `function outer() {\n  inner();\n}\nfunction inner() {\n  for (const x of [1]) { undefinedName; }\n}\nsetTimeout(outer, 10);\n`,
    '/js/mod.js': `export async function fail() {\n  throw new RangeError('rejected');\n}\n`,
  });
  const errors = [await preview.next('error', 0), await preview.next('error', 1), await preview.next('error', 2)];
  expect(errors[0]).toMatchObject({ location: { path: '/index.html', line: 9 }, message: expect.stringMatching(/^TypeError: /) as unknown });
  expect(errors[1]).toMatchObject({
    message: expect.stringMatching(/^ReferenceError: .*undefinedName/) as unknown,
    stack: expect.stringMatching(/^Uncaught ReferenceError: .*undefinedName.*\n {4}at inner \(\/js\/app\.js:5:\d+\)\n {4}at outer \(\/js\/app\.js:2:\d+\)/) as unknown,
    location: { path: '/js/app.js', line: 5 },
  });
  expect(errors[2]).toMatchObject({ message: 'RangeError: rejected', location: { path: '/js/mod.js', line: 2 } });
  expect(errors[2]!.stack).toMatch(/^Uncaught \(in promise\) RangeError: rejected\n {4}at fail \(\/js\/mod\.js:2:\d+\)/);

  await preview.content.getByText('one').click();
  expect(await preview.next('error', 3)).toMatchObject({ location: { path: '/index.html', line: 2 } });
  await preview.content.getByText('two').click();
  expect(await preview.next('error', 4)).toMatchObject({ location: { path: '/index.html', line: 5 } });
});
