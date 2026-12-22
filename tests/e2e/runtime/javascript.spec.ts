import { expect, test } from '../../harness/fixture';

const js = (code: string, files: Record<string, string> = {}) => ({
  runtime: 'javascript' as const,
  entry: '/main.js',
  files: { '/main.js': code, ...files },
});

test('runs a TypeScript project of several files', async ({ run }) => {
  const outcome = await run({
    runtime: 'typescript',
    entry: '/src/main.ts',
    files: {
      '/src/main.ts': `
        import { area, type Shape } from './shapes';
        import config from '../config.json' with { type: 'json' };
        const legacy = require('./legacy.cjs');
        import text from './note.txt';
        enum Color { Red = 1, Blue }
        const shapes: Shape[] = [{ kind: 'circle', r: 1 }, { kind: 'square', side: config.side }];
        console.log(shapes.map(area), Color[2], legacy.answer, text.trim());
        const { late } = await import('./late');
        console.log(late satisfies string);
      `,
      '/src/shapes.ts': `
        export type Shape = { kind: 'circle'; r: number } | { kind: 'square'; side: number };
        export function area(shape: Shape): number {
          return shape.kind === 'circle' ? Math.round(shape.r ** 2 * Math.PI * 100) / 100 : shape.side ** 2;
        }
      `,
      '/src/legacy.cjs': 'exports.answer = 42;',
      '/src/late.tsx': `const h = (tag: string, _: unknown, ...children: string[]) => tag + children.join('');
        /** @jsx h */
        export const late = <b>loaded late</b> as unknown as string;`,
      '/src/note.txt': 'from a text file\n',
      '/config.json': '{ "side": 3 }',
    },
  });
  expect(outcome.stderr).toBe('');
  expect(outcome.console).toBe("[ 3.14, 9 ] Blue 42 from a text file\nbloaded late");
  expect(outcome.result).toMatchObject({ exitCode: 0, reason: 'completed' });
});

test('handles modules that import each other', async ({ run }) => {
  const outcome = await run(
    js(`import { isEven } from './even.js'; console.log(isEven(10), isEven(7));`, {
      '/even.js': `import { isOdd } from './odd.js'; export const isEven = (n) => (n === 0 ? true : isOdd(n - 1));`,
      '/odd.js': `import { isEven } from './even.js'; export const isOdd = (n) => (n === 0 ? false : isEven(n - 1));`,
    }),
  );
  expect(outcome.console).toBe('true false');
});

test('reports uncaught errors at the right place of the right file', async ({ run }) => {
  const outcome = await run({
    runtime: 'typescript',
    entry: '/main.ts',
    files: {
      '/main.ts': `import { check } from './lib/check';\n\ninterface Unused { a: string }\n\ncheck(null as unknown as Unused);\n`,
      '/lib/check.ts': `type A = { a: string };\n\nexport function check(value: A): string {\n  return value.a;\n}\n`,
    },
  });
  expect(outcome.result).toMatchObject({ exitCode: 1, reason: 'error' });
  expect(outcome.stderr).toMatch(/^Uncaught TypeError: .+\n    at check \(\/lib\/check\.ts:4:\d+\)\n    at \/main\.ts:5:\d+\n$/);
  expect(outcome.events).toContainEqual({
    type: 'diagnostic',
    diagnostic: expect.objectContaining({ path: '/lib/check.ts', line: 4, severity: 'error' }) as unknown,
  });
});

test('reports unhandled rejections and errors in timers', async ({ run }) => {
  const rejected = await run(js(`async function load() {\n  throw new RangeError('late');\n}\nload();\nsetTimeout(() => console.log('never'), 200);`));
  expect(rejected.stderr).toContain('Uncaught (in promise) RangeError: late\n    at load (/main.js:2:');
  expect(rejected.console).toBe('');
  const timer = await run(js(`setTimeout(() => { throw 'just text'; }, 5);`));
  expect(timer.stderr).toBe("Uncaught 'just text'\n");
  expect(timer.result.exitCode).toBe(1);
});

test('turns syntax errors into diagnostics', async ({ run }) => {
  const outcome = await run(js('const a = 1;\nconst é = a +;\n'));
  expect(outcome.result).toMatchObject({ exitCode: 1, reason: 'error', message: 'The program could not be compiled.' });
  expect(outcome.events).toContainEqual({
    type: 'diagnostic',
    diagnostic: expect.objectContaining({ path: '/main.js', line: 2, column: 14, severity: 'error' }) as unknown,
  });
  expect(outcome.stderr).toBe('/main.js:2:14: error: Unexpected ";"\n  2 | const é = a +;\n    |              ~\n');
});

test('waits for timers, promises and built-ins, then ends', async ({ run }) => {
  const outcome = await run(
    js(`
      const digest = crypto.subtle.digest('SHA-256', new Uint8Array(3e7)).then((d) => console.log('digest', d.byteLength));
      let ticks = 0;
      const timer = setInterval(() => { console.log('tick', ++ticks); if (ticks === 3) clearInterval(timer); }, 20);
      setTimeout(console.log, 120, 'timeout', { with: 'arguments' });
      new Blob(['blob text']).text().then(console.log);
      queueMicrotask(() => console.log('microtask'));
      console.log('sync');
    `),
  );
  expect(outcome.result.reason).toBe('completed');
  expect(outcome.console.split('\n').slice(0, 2)).toEqual(['sync', 'microtask']);
  expect(outcome.console.split('\n').sort()).toEqual(
    ['blob text', 'digest 32', 'microtask', 'sync', 'tick 1', 'tick 2', 'tick 3', "timeout { with: 'arguments' }"].sort(),
  );
});

test('says where a message was logged', async ({ run }) => {
  const outcome = await run(js(`// comment\nfunction show() {\n  console.warn('here');\n}\nshow();`));
  expect(outcome.events).toContainEqual({
    type: 'console', level: 'warn', text: 'here', ansi: 'here',
    location: { path: '/main.js', line: 3, column: expect.any(Number) as unknown },
  });
});

test('reads project files with fetch and answers 404 for others', async ({ run }) => {
  const outcome = await run(
    js(
      `const a = await fetch('./data/list.json'); console.log(a.status, a.headers.get('content-type'), await a.json());
       console.log((await fetch('/nope.txt')).status, (await fetch(new URL('data/list.json', import.meta.url))).ok);`,
      { '/data/list.json': '[1, 2]' },
    ),
  );
  expect(outcome.console).toBe('200 application/json; charset=utf-8 [ 1, 2 ]\n404 true');
});

test('gives prompt() the input the program was started with', async ({ run }) => {
  const code = `console.log([prompt('Name?'), prompt('Age?'), prompt('More?'), scriptArgs]);`;
  const outcome = await run({ ...js(code), stdin: 'Ada\n36\n', args: ['--fast'] });
  expect(outcome.console).toBe("[ 'Ada', '36', null, [ '/main.js', '--fast' ] ]");
  expect(outcome.stdout).toBe('Name? Ada\nAge? 36\nMore? \n');
  expect(outcome.stderr).toContain('There is no input left for prompt()');
});

test('runs inline code that imports project files', async ({ run }) => {
  const outcome = await run({
    runtime: 'typescript', entry: '', cwd: '/lib', code: `import { one } from './one'; console.log(one as number);`,
    files: { '/lib/one.ts': 'export const one = 1;' },
  });
  expect(outcome.console).toBe('1');
});

test('starts every run clean', async ({ run }) => {
  await run(js(`globalThis.leftover = 1; Array.prototype.includes = null; console.log = null; setInterval(() => {}, 5);`), { stopAfterMs: 50 });
  const outcome = await run(js(`console.log(typeof leftover, [1].includes(1));`));
  expect(outcome.console).toBe('undefined true');
});

test('stops endless programs and keeps the page usable', async ({ run }) => {
  const stopped = await run(js('while (true) {}'), { stopAfterMs: 100 });
  expect(stopped.result).toMatchObject({ exitCode: 130, reason: 'stopped' });
  expect(stopped.result.durationMs).toBeLessThan(2000);
  const promises = await run(js('const spin = () => Promise.resolve().then(spin); spin();'), { stopAfterMs: 100 });
  expect(promises.result.reason).toBe('stopped');
  const timeout = await run({ ...js('for (;;) {}'), limits: { timeMs: 300 } });
  expect(timeout.result).toMatchObject({ exitCode: 124, reason: 'timeout' });
  expect((await run(js('console.log("alive")'))).console).toBe('alive');
});

test('cuts off a program that prints without end', async ({ run }) => {
  const outcome = await run({ ...js('for (let i = 0; ; i++) console.log("line", i);'), limits: { outputChars: 50_000 } });
  expect(outcome.result).toMatchObject({ exitCode: 137, reason: 'output-limit' });
  expect(outcome.console.length).toBeLessThanOrEqual(50_000);
  expect(outcome.console.length).toBeGreaterThan(40_000);
});

test('ends a program that waits for nothing', async ({ run }) => {
  const outcome = await run(js(`console.log('start'); await new Promise(() => {});`));
  expect(outcome.result).toMatchObject({ exitCode: 13, reason: 'error' });
  expect(outcome.stderr).toContain('never settled');
});

test('several programs can run side by side', async ({ harness }) => {
  const texts = await harness.evaluate(async () => {
    const program = (n: number) => ({
      runtime: 'javascript' as const, entry: '/a.js',
      files: { '/a.js': `for (let i = 0; i < 3; i++) { console.log(${n}); await new Promise((r) => setTimeout(r, 10)); }` },
    });
    const outcomes = await Promise.all([1, 2, 3, 4].map((n) => window.harness.run(program(n))));
    return outcomes.map((outcome) => outcome.console);
  });
  expect(texts).toEqual(['1\n1\n1', '2\n2\n2', '3\n3\n3', '4\n4\n4']);
});

test('refuses to run without consent', async ({ harness }) => {
  const outcome = await harness.evaluate(async () => {
    const asked: string[] = [];
    window.harness.manager.setAuthorizer((request) => {
      asked.push(request.entry);
      return Promise.resolve(false);
    });
    const denied = await window.harness.run({ runtime: 'javascript', entry: '/a.js', files: { '/a.js': 'console.log(1)' } });
    window.harness.manager.setAuthorizer(() => Promise.resolve(true));
    return { asked, denied };
  });
  expect(outcome.asked).toEqual(['/a.js']);
  expect(outcome.denied.console).toBe('');
  expect(outcome.denied.result).toMatchObject({ exitCode: 126, reason: 'denied' });
});
