import type { SimpleRequest } from '../../harness/main';
import { expect, openHarness, test } from '../../harness/fixture';

const py = (code: string, files: SimpleRequest['files'] = {}, more: Partial<SimpleRequest> = {}): SimpleRequest => ({
  runtime: 'python',
  entry: '/main.py',
  files: { '/main.py': code, ...files },
  ...more,
});

test('runs a program with arguments and Unicode output', async ({ run }) => {
  const outcome = await run(py('import sys\nprint("hällo 🦆", sys.argv, __name__, sys.version_info[:2])', {}, { args: ['a', 'b c'] }));
  expect(outcome.stdout).toBe("hällo 🦆 ['main.py', 'a', 'b c'] __main__ (3, 14)\n");
  expect(outcome.result).toMatchObject({ exitCode: 0, reason: 'completed' });
});

test('shows tracebacks without its own frames and marks the line', async ({ run }) => {
  const outcome = await run(
    py('import lib.tools as t\n\ndef main():\n    t.go({})\n\nmain()\n', { '/lib/tools.py': 'def go(x):\n    ö = 1; return x["key"]\n' }),
  );
  expect(outcome.stderr).toBe(
    [
      'Traceback (most recent call last):',
      '  File "/main.py", line 6, in <module>',
      '    main()',
      '    ~~~~^^',
      '  File "/main.py", line 4, in main',
      '    t.go({})',
      '    ~~~~^^^^',
      '  File "/lib/tools.py", line 2, in go',
      '    ö = 1; return x["key"]',
      '                  ~^^^^^^^',
      "KeyError: 'key'",
      '',
    ].join('\n'),
  );
  expect(outcome.events).toContainEqual({
    type: 'diagnostic',
    diagnostic: { path: '/lib/tools.py', line: 2, column: 19, endLine: 2, endColumn: 27, severity: 'error', message: "KeyError: 'key'", source: 'Python' },
  });
  expect(outcome.result).toMatchObject({ exitCode: 1, reason: 'error' });
});

test('shows chained exceptions and syntax errors', async ({ run }) => {
  const chained = await run(py('try:\n    1 / 0\nexcept ZeroDivisionError as e:\n    raise ValueError("no") from e\n'));
  expect(chained.stderr).toContain('ZeroDivisionError: division by zero\n\nThe above exception was the direct cause');
  expect(chained.stderr).not.toContain('_duckcode');
  const syntax = await run(py('x = 1\nif x\n    print(1)\n'));
  expect(syntax.stderr).toBe('  File "/main.py", line 2\n    if x\n        ^\nSyntaxError: expected \':\'\n');
  expect(syntax.events).toContainEqual({
    type: 'diagnostic',
    diagnostic: expect.objectContaining({ path: '/main.py', line: 2, column: 5, message: "SyntaxError: expected ':'" }) as unknown,
  });
});

test('returns exit codes and runs exit handlers', async ({ run }) => {
  const exit = await run(py('import sys, atexit\natexit.register(print, "bye")\nsys.exit(3)'));
  expect([exit.stdout, exit.result.exitCode]).toEqual(['bye\n', 3]);
  const text = await run(py('raise SystemExit("stopped because of x")'));
  expect([text.stderr, text.result.exitCode]).toEqual(['stopped because of x\n', 1]);
  const hard = await run(py('import os\nprint("a", flush=True)\nos._exit(7)'));
  expect([hard.stdout, hard.result.exitCode]).toEqual(['a\n', 7]);
});

test('waits for input while the program runs', async ({ run }) => {
  const outcome = await run(
    py('name = input("Name? ")\nprint("Hi", name)\nimport sys\nfor line in sys.stdin: print("got", line.rstrip())\ntry: input()\nexcept EOFError as e: print(e)', {}, { interactive: true }),
    { input: ['Ädä\n', 'one\ntwo\n'] },
  );
  expect(outcome.stdout).toBe('Name? Hi Ädä\ngot one\ngot two\nEOF when reading a line\n');
  const piped = await run(py('import sys\nprint(sum(map(int, sys.stdin.read().split())), sys.stdin.isatty())', {}, { stdin: '1 2\n3' }));
  expect(piped.stdout).toBe('6 False\n');
});

test('sees the project’s files and gives changes back', async ({ run }) => {
  const outcome = await run(
    py(
      `import os, pathlib
print(os.getcwd(), sorted(os.listdir()), open("data.csv").read())
open("out.txt", "w").write("written ü")
os.makedirs("a/b"); open("a/b/c.bin", "wb").write(bytes([0, 255]))
os.remove("old.txt"); os.rename("move.txt", "a/moved.txt")
pathlib.Path("keep.txt").read_text()`,
      { '/old.txt': 'x', '/move.txt': 'm', '/data.csv': '1,2', '/keep.txt': 'k' },
    ),
  );
  expect(outcome.stdout).toBe("/project ['data.csv', 'keep.txt', 'main.py', 'move.txt', 'old.txt'] 1,2\n");
  // The harness applies the changes the way the terminal does.
  expect(outcome.files).toEqual({
    '/main.py': expect.any(String) as unknown, '/data.csv': '1,2', '/keep.txt': 'k',
    '/out.txt': 'written ü', '/a/b/c.bin': [0, 255], '/a/moved.txt': 'm',
  });
  const changed = outcome.events.flatMap((event) => (event.type === 'files' ? event.changes.map(({ path }) => path) : []));
  expect(changed).not.toContain('/keep.txt');
  expect(changed).not.toContain('/data.csv');
});

test('reports files while a program goes on', async ({ run }) => {
  const outcome = await run(
    py('import time\nfor i in range(3):\n    open(f"{i}.txt", "w").write(str(i))\n    time.sleep(0.3)\ntime.sleep(100)'),
    { stopAfterMs: 1200 },
  );
  expect(outcome.result.reason).toBe('stopped');
  expect(Object.keys(outcome.files).sort()).toEqual(['/0.txt', '/1.txt', '/2.txt', '/main.py']);
});

test('respects the working directory', async ({ run }) => {
  const outcome = await run(py('', { '/src/app.py': 'import os, sys, helper\nprint(os.getcwd(), sys.argv[0], helper.x)', '/src/helper.py': 'x = 1' }, { entry: '/src/app.py', cwd: '/src' }));
  expect(outcome.stdout).toBe('/project/src app.py 1\n');
});

test('project modules take precedence over library modules', async ({ run }) => {
  const outcome = await run(
    py('import calendar, random, json, numpy\nprint(calendar.mine, random.mine, json.loads("[1]"), numpy.mine)', {
      '/calendar.py': 'mine = "calendar"', '/random/__init__.py': 'mine = "random"', '/json/data.txt': '', '/numpy.py': 'mine = "numpy"',
    }),
  );
  expect(outcome.stderr).toBe('');
  expect(outcome.stdout).toBe('calendar random [1] numpy\n');
  expect(outcome.events.some((event) => event.type === 'phase' && event.phase === 'installing')).toBe(false);
});

test('time.sleep and asyncio behave like in a normal Python', async ({ run }) => {
  const outcome = await run(
    py(`import asyncio, time
start = time.monotonic(); time.sleep(0.2); print(0.15 < time.monotonic() - start < 1.5)
async def job(n):
    await asyncio.sleep(0.05); return n * 2
async def main():
    asyncio.create_task(asyncio.sleep(1000))
    try: asyncio.run(job(1))
    except RuntimeError as error: print(error)
    return await asyncio.gather(*(job(i) for i in range(3)))
print(asyncio.run(main())); print(asyncio.run(main()))
try: asyncio.get_running_loop()
except RuntimeError as error: print(error)`),
  );
  const nested = 'asyncio.run() cannot be called from a running event loop';
  expect(outcome.stdout).toBe(`True\n${nested}\n[0, 2, 4]\n${nested}\n[0, 2, 4]\nno running event loop\n`);
});

test('every run starts with a clean interpreter and its own randomness', async ({ run }) => {
  const code = 'import builtins, random, os\nprint(random.random(), hasattr(builtins, "leftover"), os.path.exists("/tmp/x"))\nbuiltins.leftover = 1; open("/tmp/x", "w").close()';
  const [first, second] = [await run(py(code)), await run(py(code))];
  expect(first.stdout).toMatch(/^0\.\d+ False False\n$/);
  expect(second.stdout).toMatch(/^0\.\d+ False False\n$/);
  expect(first.stdout).not.toBe(second.stdout);
});

test('explains modules that can’t be there', async ({ run }) => {
  const flask = await run(py('import flask'));
  expect(flask.stderr).toContain("ModuleNotFoundError: No module named 'flask'\nDuckCode can install packages of the Pyodide collection, and “flask” isn’t one of them.");
  const turtle = await run(py('from turtle import *'));
  expect(turtle.stderr).toContain('“turtle” is part of Python, but it can’t work in a browser. It opens desktop windows');
});

test('stops endless loops, floods and runaway recursion', async ({ run }) => {
  const loop = await run(py('while True: pass'), { stopAfterMs: 200 });
  expect(loop.result).toMatchObject({ exitCode: 130, reason: 'stopped' });
  const flood = await run(py('while True: print("line")', {}, { limits: { outputChars: 20_000 } }));
  expect(flood.result).toMatchObject({ exitCode: 137, reason: 'output-limit' });
  expect(flood.stdout.length).toBeLessThanOrEqual(20_000);
  const deep = await run(py('def f(n): return f(n + 1)\nf(0)'));
  expect(deep.stderr).toContain('RecursionError: maximum recursion depth exceeded');
  expect((await run(py('print("alive")'))).stdout).toBe('alive\n');
});

test('runs inline code next to project files', async ({ run }) => {
  const outcome = await run(py('', { '/data.py': 'x = 42' }, { entry: '', code: 'import data\nprint(data.x)\nraise ValueError("boom")' }));
  expect(outcome.stdout).toBe('42\n');
  expect(outcome.stderr).toBe('Traceback (most recent call last):\n  File "<string>", line 3, in <module>\n    raise ValueError("boom")\nValueError: boom\n');
});

test('offers an interactive mode', async ({ run }) => {
  const outcome = await run(py('', {}, { entry: '', interactive: true }), {
    input: ['x = 20\n', 'def f(n):\n', '    return n + 1\n', '\n', 'f(x)\n', 'undefined_name\n', 'open("made.txt", "w").write("x")\n', 'exit(4)\n'],
  });
  expect(outcome.stdout).toBe(
    'Python 3.14.2 on WebAssembly. Type exit() or press Ctrl+D to leave.\n>>> >>> ... ... >>> 21\n>>> >>> 1\n>>> ',
  );
  expect(outcome.stderr).toContain("NameError: name 'undefined_name' is not defined");
  expect(outcome.stderr).not.toContain('_duckcode');
  expect(outcome.files['/made.txt']).toBe('x');
  expect(outcome.result.exitCode).toBe(4);
});

test('works in browsers that can’t pause WebAssembly', async ({ browser }) => {
  // Takes stack switching away from the page and from every worker of the sandbox.
  const page = await openHarness(browser, (context) =>
    context.addInitScript(() => {
      Reflect.deleteProperty(WebAssembly, 'Suspending');
      const NativeBlob = Blob;
      globalThis.Blob = class extends NativeBlob {
        constructor(parts: BlobPart[] = [], options?: BlobPropertyBag) {
          super(options?.type === 'text/javascript' ? ['delete WebAssembly.Suspending;', ...parts] : parts, options);
        }
      };
    }),
  );
  const outcome = await page.evaluate(async () => {
    const { manager, run } = window.harness;
    const { stdin, repl } = manager.descriptor('python');
    const files = {
      '/main.py': 'import asyncio, time\nprint(input("? "))\ntime.sleep(0.05)\nasync def late():\n    await asyncio.sleep(0.05); print("late")\nasyncio.ensure_future(late())\ntry: input()\nexcept EOFError as e: print(e)',
    };
    return { stdin, repl, ...(await run({ runtime: 'python', entry: '/main.py', files, stdin: 'given\n', interactive: true })) };
  });
  expect(outcome).toMatchObject({ stdin: 'upfront', repl: false, stdout: '? given\nEOF when reading a line\nlate\n', result: { exitCode: 0 } });
  expect(outcome.stderr).toContain('This browser can’t pause Python to wait for input.');
  await page.context().close();
});
