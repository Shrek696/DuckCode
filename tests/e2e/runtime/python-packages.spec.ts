import { expect, openHarness, test } from '../../harness/fixture';

/** These tests load real packages from cdn.jsdelivr.net, so they need a connection. */
const py = (code: string, files: Record<string, string> = {}) => ({
  runtime: 'python' as const, entry: '/main.py', files: { '/main.py': code, ...files },
});

test('installs packages a program imports, and announces where they come from', async ({ run }) => {
  const first = await run(py('import helper', { '/helper.py': 'import numpy as np\nprint(np.arange(6).reshape(2, 3).sum(axis=0))' }));
  expect(first.stderr).toBe('');
  expect(first.stdout).toBe('[3 5 7]\n');
  expect(first.events).toContainEqual({ type: 'phase', phase: 'installing', detail: 'numpy from cdn.jsdelivr.net' });
  const second = await run(py('import numpy\nprint(numpy.eye(2).trace())'));
  expect(second.stdout).toBe('2.0\n');
  expect(second.events).toContainEqual({ type: 'phase', phase: 'installing', detail: 'numpy' });
});

test('shows Matplotlib figures as pictures', async ({ run, harness }) => {
  await run(py('import matplotlib.pyplot as plt\nplt.plot([1, 4, 9])\nplt.title("Squares")\nplt.show()\nprint(plt.get_fignums())'));
  const image = await harness.evaluate(async () => {
    const outcome = await window.harness.run({
      runtime: 'python', entry: '/main.py',
      files: { '/main.py': 'import matplotlib.pyplot as plt\nplt.plot([1, 4, 9])\nplt.title("Squares")\nplt.show()\nprint(plt.get_fignums())' },
    });
    const event = outcome.events.find((candidate) => candidate.type === 'image');
    if (event?.type !== 'image') return outcome;
    const bitmap = await createImageBitmap(new Blob([event.bytes as BlobPart], { type: event.mime }));
    return { title: event.title, width: bitmap.width, height: bitmap.height, stdout: outcome.stdout };
  });
  expect(image).toEqual({ title: 'Squares', width: 1280, height: 960, stdout: '[]\n' });
});

test('installs packages that are imported on the fly', async ({ run }) => {
  const outcome = await run(py('import importlib\nyaml = importlib.import_module("yaml")\nprint(yaml.safe_load("a: [1, 2]"))'));
  expect(outcome.stdout).toBe("{'a': [1, 2]}\n");
  const phases = outcome.events.flatMap((event) => (event.type === 'phase' ? [event.phase] : []));
  expect(phases.slice(-3)).toEqual(['running', 'installing', 'running']);
});

test('refuses a package whose content was changed', async ({ browser }) => {
  const page = await openHarness(browser, (context) =>
    context.route('https://cdn.jsdelivr.net/**', async (route) => {
      const response = await route.fetch();
      const body = await response.body();
      body[body.length >> 1]! ^= 1;
      await route.fulfill({ response, body });
    }),
  );
  const outcome = await page.evaluate((request) => window.harness.run(request), py('import yaml\nprint("ran anyway")'));
  expect(outcome.stdout).toBe('');
  expect(outcome.result.exitCode).toBe(1);
  expect(outcome.result.message).toMatch(/^pyyaml-.+\.whl arrived damaged and was not used\./);
  await page.context().close();
});

test('a program can only ask for packages of the pinned list', async ({ run }) => {
  // The request comes out of the sandbox, so it can say anything.
  const outcome = await run(
    py(`from _duckcode import host
from pyodide.ffi import run_sync, to_js
for names in (["../../etc/passwd"], ["https://example.com/x.whl"], [1], []):
    try: run_sync(host.install(to_js(names))); print("done")
    except Exception as error: print(str(error)[:90])`),
  );
  expect(outcome.stdout.split('\n')).toEqual([
    expect.stringContaining('is not in the Pyodide package collection') as unknown,
    expect.stringContaining('is not in the Pyodide package collection') as unknown,
    expect.stringContaining('Expected package names') as unknown,
    'done',
    '',
  ]);
});

test('pip lists packages and installs them in advance', async ({ browser }) => {
  const page = await openHarness(browser);
  const outcome = await page.evaluate(async () => {
    const { listPackages, installPackages } = window.harness.pip;
    const find = async (name: string) => (await listPackages()).find((entry) => entry.name === name);
    const before = await find('python-dateutil');
    const added = await installPackages(['Python_DateUtil']);
    const unknown = await installPackages(['no-such-thing']).catch((error: Error) => error.message);
    return { count: (await listPackages()).length, before, added, after: await find('python-dateutil'), unknown };
  });
  expect(outcome.count).toBeGreaterThan(250);
  expect(outcome.before).toMatchObject({ installed: false });
  expect(outcome.added.map(({ name }) => name).sort()).toEqual(['python-dateutil', 'six']);
  expect(outcome.after).toMatchObject({ installed: true });
  expect(outcome.unknown).toBe('“no-such-thing” is not in the Pyodide package collection.');
  await page.context().close();
});

test('eviction removes packages as well', async ({ harness, run }) => {
  await run(py('import yaml'));
  const left = await harness.evaluate(async () => {
    const urls = async () => (await (await caches.open('duckcode-runtimes-v1')).keys()).map(({ url }) => url);
    const before = await urls();
    await window.harness.manager.evict('python');
    return { packages: before.filter((url) => url.startsWith('https://cdn.jsdelivr.net/')).length, after: (await urls()).filter((url) => /pyodide/.test(url)) };
  });
  expect(left.packages).toBeGreaterThan(0);
  expect(left.after).toEqual([]);
});
