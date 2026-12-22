import type { Page } from '@playwright/test';
import type { Pause, SimpleRequest } from '../../harness/main';
import { expect, test } from '../../harness/fixture';

type Steps = Parameters<Window['harness']['debug']>[1];

const PROGRAM = `import json

def total(prices, rate):
    result = 0
    for price in prices:
        result += price * rate
    return result

class Basket:
    def __init__(self, owner):
        self.owner = owner
        self.items = [1, 2, 3]

basket = Basket("Ada")
answer = total(basket.items, 2)
print("total", answer)
`;

const request = (code: string, breakpoints: (number | [number, string])[], more: Partial<SimpleRequest> = {}): SimpleRequest => ({
  runtime: 'python',
  entry: '/main.py',
  files: { '/main.py': code, ...more.files },
  debug: { breakpoints: breakpoints.map((at) => (typeof at === 'number' ? { path: '/main.py', line: at } : { path: '/main.py', line: at[0], condition: at[1] })), ...more.debug },
  ...(more.interactive && { interactive: true }),
});
const debug = (harness: Page, program: SimpleRequest, steps: Steps = []) =>
  harness.evaluate(([p, s]) => window.harness.debug(p, s), [program, steps] as const);
const places = (pauses: Pause[]) => pauses.map(({ stack }) => stack[0]);

test('offers debugging where the browser can pause a program', async ({ harness }) => {
  expect(await harness.evaluate(() => window.harness.manager.descriptor('python').debugger)).toBe(true);
  expect(await harness.evaluate(() => window.harness.manager.descriptor('javascript').debugger)).toBe(false);
});

test('stops at breakpoints with the stack and the variables', async ({ harness }) => {
  const { pauses, stdout, result } = await debug(harness, request(PROGRAM, [6]));
  expect(places(pauses)).toEqual(['total:6', 'total:6', 'total:6']);
  expect(pauses[1]).toMatchObject({
    reason: 'breakpoint',
    stack: ['total:6', 'main program:15'],
    scopes: { Local: ['prices = [1, 2, 3]', 'rate = 2', 'result = 2', 'price = 2'], Global: ['basket = Basket object'] },
  });
  expect(stdout).toBe('total 12\n');
  expect(result).toMatchObject({ exitCode: 0, reason: 'completed' });
});

test('steps over, into and out of functions, and not into libraries', async ({ harness }) => {
  const { pauses } = await debug(harness, request(PROGRAM, [14]), [
    { step: 'stepOver' }, { step: 'stepInto' }, { step: 'stepOver' }, { step: 'stepOut' }, { step: 'stepOver' },
  ]);
  expect(places(pauses)).toEqual(['main program:14', 'main program:15', 'total:4', 'total:5', 'main program:16']);
  expect(pauses.map(({ reason }) => reason)).toEqual(['breakpoint', 'step', 'step', 'step', 'step']);
  const library = await debug(harness, request('import json\nx = 1\ny = json.dumps([x])\nz = sorted([2, 1], key=lambda n: -n)\nprint(y)\n', [3]), [
    { step: 'stepInto' }, { step: 'stepInto' }, { step: 'stepOut' }, { step: 'stepOver' },
  ]);
  expect(places(library.pauses)).toEqual(['main program:3', 'main program:4', '<lambda>:4', 'main program:5']);
});

test('evaluates expressions, changes variables and opens objects', async ({ harness }) => {
  const { pauses, stdout } = await debug(harness, request(PROGRAM, [7]), [
    { step: 'resume', evaluate: ['result * 10', 'prices', 'basket', '{"a": (1, [2])}', 'nope', '1 +', 'rate / 0', 'result = 100', 'print("from the debugger")'] },
  ]);
  expect(pauses[0]!.answers).toEqual([
    'int 120',
    'list [1, 2, 3] | [0] = 1 | [1] = 2 | [2] = 3',
    "Basket Basket object | owner = 'Ada' | items = [1, 2, 3]",
    "dict {'a': (1, [2])} | 'a' = (1, [2])",
    "NameError: name 'nope' is not defined",
    expect.stringMatching(/^SyntaxError: /) as unknown,
    'ZeroDivisionError: division by zero',
    'NoneType None',
    'NoneType None',
  ]);
  expect(stdout).toBe('from the debugger\ntotal 100\n');
});

test('obeys conditions, and moves breakpoints from comments to the next statement', async ({ harness }) => {
  const code = 'n = 0\nwhile n < 5:\n    # count\n\n    n += 1\nprint(n)\n';
  const conditional = await debug(harness, request(code, [[5, 'n == 3']]));
  expect(conditional.pauses.map(({ scopes }) => scopes.Global)).toEqual([['n = 3']]);
  const moved = await debug(harness, request(code, [[3, 'n > 3']]));
  expect(places(moved.pauses)).toEqual(['main program:5']);
});

test('pauses at uncaught errors, then reports them as usual', async ({ harness }) => {
  const { pauses, stderr, result } = await debug(harness, request('def f(values):\n    return values[9]\n\ntry: f([])\nexcept IndexError: pass\nf([1])\n', [99]));
  expect(pauses).toHaveLength(1);
  expect(pauses[0]).toMatchObject({
    reason: 'exception', message: 'IndexError: list index out of range', stack: ['f:2', 'main program:6'], scopes: { Local: ['values = [1]'] },
  });
  expect(stderr).toContain('  File "/main.py", line 6, in <module>\n');
  expect(stderr).not.toMatch(/bdb|_duckcode/);
  expect(result.exitCode).toBe(1);
  const exit = await debug(harness, request('import sys\nsys.exit(3)', [99]));
  expect([exit.pauses.length, exit.result.exitCode]).toEqual([0, 3]);
});

test('works in other files, with recursion, generators and async functions', async ({ harness }) => {
  const program: SimpleRequest = {
    runtime: 'python', entry: '/main.py',
    files: {
      '/main.py': 'import asyncio\nfrom lib.tools import fact, count\nprint(fact(3), sum(count(2)))\nasync def work(n):\n    await asyncio.sleep(0.01)\n    return n\nasync def main():\n    return sum(await asyncio.gather(work(1), work(2)))\nprint(asyncio.run(main()))\n',
      '/lib/tools.py': 'def fact(n):\n    return 1 if n < 2 else n * fact(n - 1)\ndef count(n):\n    for i in range(n):\n        yield i\n',
    },
    debug: { breakpoints: [{ path: '/lib/tools.py', line: 2, condition: 'n == 1' }, { path: '/lib/tools.py', line: 5 }, { path: '/main.py', line: 6 }] },
  };
  const { pauses, stdout } = await debug(harness, program);
  expect(places(pauses)).toEqual(['fact:2', 'count:5', 'count:5', 'work:6', 'work:6']);
  expect(pauses[0]!.stack).toEqual(['fact:2', 'fact:2', 'fact:2', 'main program:3']);
  expect(stdout).toBe('6 1\n3\n');
});

// Known gap: fails since the debugger's first version, see "Good to know" in the README.
test.fixme('takes new breakpoints while the program waits, and stops on entry', async ({ harness }) => {
  const outcome = await harness.evaluate(async () => {
    const files = { files: [{ path: '/main.py', content: 'import time\ndone = False\nfor i in range(200):\n    time.sleep(0.02)\n    done = i > 100\nprint("end")\n' }], dirs: [] };
    const handle = window.harness.manager.run({ runtime: 'python', entry: '/main.py', files, debug: { breakpoints: [], stopOnEntry: true } });
    const seen: string[] = [];
    handle.on((event) => {
      if (event.type !== 'paused') return;
      seen.push(`${event.pause.reason}:${event.pause.frames[0]!.line}`);
      if (seen.length === 1) {
        handle.debug!.resume();
        setTimeout(() => handle.debug!.setBreakpoints([{ path: '/main.py', line: 5 }]), 300);
      } else if (seen.length === 2) {
        handle.debug!.setBreakpoints([]);
        handle.debug!.resume();
      }
    });
    const { reason } = await handle.done;
    return { seen, reason };
  });
  expect(outcome).toEqual({ seen: ['entry:1', 'breakpoint:5'], reason: 'completed' });
});

test('keeps input working, survives odd objects, and can be stopped while paused', async ({ harness }) => {
  const odd = await debug(harness, request('class Odd:\n    __slots__ = ("a", "b")\n    def __init__(self): self.a = 1\n    def __repr__(self): raise ValueError("no")\nodd = Odd()\nlong = list(range(1000))\ntext = "x" * 100000\nprint("end")\n', [8]), [
    { step: 'resume', evaluate: ['odd', 'long', 'len(text)'] },
  ]);
  const [first, second, third] = odd.pauses[0]!.answers;
  expect(first).toMatch(/^Odd <Odd instance at 0x[0-9a-f]+> \| a = 1$/);
  expect(second).toMatch(/^list \[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, \.\.\.\] \| \[0\] = 0 .* \| \[99\] = 99 \| … = 900 more$/);
  expect(third).toBe('int 100000');

  const outcome = await harness.evaluate(async () => {
    const files = { files: [{ path: '/main.py', content: 'name = input("? ")\nprint("hi", name)\nprint("never")\n' }], dirs: [] };
    const handle = window.harness.manager.run({ runtime: 'python', entry: '/main.py', files, interactive: true, debug: { breakpoints: [{ path: '/main.py', line: 3 }] } });
    let stdout = '';
    handle.on((event) => {
      if (event.type === 'stdout') stdout += event.text;
      if (event.type === 'stdin-request') handle.write('Ada\n');
      if (event.type === 'paused') setTimeout(() => handle.stop(), 50);
    });
    return { ...(await handle.done), stdout };
  });
  expect(outcome).toMatchObject({ reason: 'stopped', exitCode: 130, stdout: '? hi Ada\n' });
});

test('hardly slows a program down', async ({ harness }) => {
  const code = 'import time\nstart = time.perf_counter()\nn = 0\nfor i in range(1_000_000):\n    n += i\nprint(time.perf_counter() - start)\nprint("last")\n';
  const [plain, watched] = await harness.evaluate(async (source) => {
    const files = { '/main.py': source };
    const seconds = (stdout: string) => Number(stdout.split('\n')[0]);
    return [
      seconds((await window.harness.run({ runtime: 'python', entry: '/main.py', files })).stdout),
      seconds((await window.harness.debug({ runtime: 'python', entry: '/main.py', files, debug: { breakpoints: [{ path: '/main.py', line: 7 }] } })).stdout),
    ];
  }, code);
  test.info().annotations.push({ type: 'seconds', description: `${plain} plain, ${watched} with a breakpoint` });
  expect(watched).toBeLessThan(plain! * 3 + 0.2);
});
