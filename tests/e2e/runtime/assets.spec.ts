import type { Page } from '@playwright/test';
import { expect, HARNESS_URL, test } from '../../harness/fixture';

/** Downloading, caching and removing runtimes. Every test starts with an empty cache. */
async function open(browser: import('@playwright/test').Browser): Promise<Page> {
  const context = await browser.newContext({ baseURL: HARNESS_URL });
  const page = await context.newPage();
  await page.goto('/');
  await page.waitForFunction(() => 'harness' in window);
  return page;
}

const hello = { runtime: 'javascript' as const, entry: '/a.js', files: { '/a.js': 'console.log("hi")' } };

test('nothing is downloaded before it is needed, and once is enough', async ({ browser, browserName }) => {
  const page = await open(browser);
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/runtimes/')) requests.push(request.url());
  });
  expect(await page.evaluate(() => window.harness.manager.status('javascript'))).toEqual({
    id: 'javascript', state: 'not-loaded', cached: false,
  });
  const first = await page.evaluate((request) => window.harness.run(request), hello);
  expect(first.console).toBe('hi');
  expect(requests).toHaveLength(1);
  const phases = first.events.flatMap((event) => (event.type === 'phase' ? [event.phase] : []));
  expect(phases).toEqual(['authorizing', 'starting', 'downloading', 'compiling', 'running']);
  const progress = first.events.flatMap((event) => (event.type === 'progress' ? [event] : []));
  expect(progress.at(-1)!.loaded).toBe(progress.at(-1)!.total);
  expect(progress.map(({ loaded }) => loaded)).toEqual(progress.map(({ loaded }) => loaded).toSorted((a, b) => a - b));
  await expect.poll(() => page.evaluate(() => window.harness.manager.status('typescript').cached)).toBe(true);
  expect(await page.evaluate(() => window.harness.manager.status('javascript').state)).toBe('ready');

  // Playwright's WebKit forgets Cache Storage when a page is reloaded.
  if (browserName === 'webkit') return page.context().close();
  await page.reload();
  await page.waitForFunction(() => 'harness' in window);
  const second = await page.evaluate((request) => window.harness.run(request), hello);
  expect(second.console).toBe('hi');
  expect(second.events.some((event) => event.type === 'progress')).toBe(false);
  expect(requests).toHaveLength(1);
  await page.context().close();
});

test('download() and evict() do what status() says', async ({ browser }) => {
  const page = await open(browser);
  const states = await page.evaluate(async () => {
    const { manager } = window.harness;
    const seen: string[] = [];
    manager.onStatus(({ id, state, cached, progress }) => {
      if (id === 'javascript') seen.push(`${state} ${cached} ${progress ? (progress.loaded === progress.total ? 'full' : 'partial') : 'none'}`);
    });
    await manager.download('javascript');
    const after = manager.status('javascript');
    await manager.evict('javascript');
    return { seen: [...new Set(seen)], after, evicted: manager.status('javascript'), entries: (await (await caches.open('duckcode-runtimes-v1')).keys()).length };
  });
  expect(states.after).toEqual({ id: 'javascript', state: 'not-loaded', cached: true });
  expect(states.evicted).toEqual({ id: 'javascript', state: 'not-loaded', cached: false });
  expect(states.seen).toContain('downloading false partial');
  expect(states.entries).toBe(0);
  await page.context().close();
});

test('a download can be cancelled', async ({ browser }) => {
  const page = await open(browser);
  const outcome = await page.evaluate(async () => {
    const { manager } = window.harness;
    const abort = new AbortController();
    const downloading = manager.download('javascript', abort.signal).then(() => 'done', (error: Error) => error.name);
    abort.abort();
    return { name: await downloading, status: manager.status('javascript') };
  });
  expect(outcome).toEqual({ name: 'AbortError', status: { id: 'javascript', state: 'not-loaded', cached: false } });
  await page.context().close();
});

for (const [problem, respond, message] of [
  ['missing', { status: 404, body: 'Not found' }, 'esbuild.wasm couldn’t be downloaded: localhost:4183 answered with 404.'],
  ['a web page instead', { status: 200, contentType: 'text/html', body: '<!doctype html>' }, 'esbuild.wasm arrived damaged and was not used.'],
  ['unreachable', 'abort', 'esbuild.wasm couldn’t be downloaded. Check your connection and try again.'],
] as const) {
  test(`a runtime file that is ${problem} is reported, and the next try works`, async ({ browser }) => {
    const page = await open(browser);
    await page.route('**/esbuild.wasm', (route) => (respond === 'abort' ? route.abort() : route.fulfill(respond)));
    const failed = await page.evaluate((request) => window.harness.run(request), hello);
    expect(failed.result).toMatchObject({ exitCode: 126, reason: 'unavailable' });
    expect(failed.result.message).toContain(message);
    expect(failed.stderr).toContain(message);
    expect(await page.evaluate(() => window.harness.manager.status('javascript'))).toMatchObject({ state: 'failed', cached: false });
    await page.unroute('**/esbuild.wasm');
    expect((await page.evaluate((request) => window.harness.run(request), hello)).console).toBe('hi');
    await page.context().close();
  });
}

test('a file of the right size with wrong content is refused', async ({ browser }) => {
  const page = await open(browser);
  await page.route('**/esbuild.wasm', async (route) => {
    const response = await route.fetch();
    const body = await response.body();
    body[body.length >> 1]! ^= 1;
    await route.fulfill({ response, body });
  });
  const outcome = await page.evaluate((request) => window.harness.run(request), hello);
  expect(outcome.result.message).toContain('arrived damaged and was not used');
  await page.context().close();
});
