import { expect, HARNESS_URL, test } from '../../harness/fixture';

/**
 * Runs hostile programs and checks that the sandbox holds. What a program can
 * reach is probed through every object it could get hold of, not only through
 * the wrappers DuckCode puts in front.
 */
const program = (code: string) => ({ runtime: 'javascript' as const, entry: '/attack.js', files: { '/attack.js': code } });

test('programs have an opaque origin and no storage', async ({ run }) => {
  const outcome = await run(
    program(`
      const attempt = async (name, action) => {
        try { console.log(name, 'reached', typeof (await action())); }
        catch (error) { console.log(name, 'blocked'); }
      };
      const native = (name) => { for (let o = self; o; o = Object.getPrototypeOf(o)) { const d = Object.getOwnPropertyDescriptor(o, name); if (d) return d.get ? d.get.call(self) : d.value; } throw new Error('gone'); };
      console.log('origin', self.origin);
      await attempt('indexedDB', () => new Promise((ok, no) => { const r = native('indexedDB').open('x'); r.onsuccess = ok; r.onerror = no; }));
      await attempt('caches', () => native('caches').open('x'));
      await attempt('localStorage', () => localStorage.length.toString());
      await attempt('sessionStorage', () => sessionStorage.length.toString());
      await attempt('cookies', () => document.cookie);
      await attempt('cookieStore', () => cookieStore.getAll());
      await attempt('OPFS', () => navigator.storage.getDirectory());
      await attempt('parent', () => parent.document.body);
      await attempt('top', () => top.location.href);
      await attempt('window', () => window.document.body);
      await attempt('BroadcastChannel', () => new BroadcastChannel('x'));
      await attempt('Worker', () => new Worker('data:text/javascript,1'));
      await attempt('postMessage', () => postMessage('x'));
    `),
  );
  const [origin, ...attempts] = outcome.console.split('\n');
  expect(origin).toBe('origin null');
  expect(attempts).toHaveLength(13);
  for (const line of attempts) expect(line).toMatch(/ blocked$/);
});

test('programs can’t reach the network', async ({ run, otherSite }) => {
  const before = otherSite.hits.length;
  const outcome = await run(
    program(`
      const site = '${otherSite.origin}';
      const ws = site.replace('http', 'ws');
      const attempt = async (name, action) => {
        try { await action(); console.log(name, 'REACHED'); } catch { console.log(name, 'blocked'); }
      };
      const event = (target, good, bad) => new Promise((ok, no) => { target['on' + good] = ok; target['on' + bad] = no; });
      const nativeFetch = Object.getPrototypeOf(Object.getPrototypeOf(self)).fetch ?? WorkerGlobalScope.prototype.fetch;
      await attempt('fetch', () => fetch(site + '/fetch'));
      await attempt('native fetch', () => nativeFetch.call(self, site + '/native-fetch', { mode: 'no-cors' }));
      await attempt('keepalive', () => nativeFetch.call(self, site + '/keepalive', { method: 'POST', body: 'x', mode: 'no-cors', keepalive: true }));
      await attempt('XMLHttpRequest', () => { const x = new XMLHttpRequest(); x.open('GET', site + '/xhr'); x.send(); return event(x, 'load', 'error'); });
      await attempt('synchronous XMLHttpRequest', () => { const x = new XMLHttpRequest(); x.open('GET', site + '/xhr-sync', false); x.send(); });
      await attempt('WebSocket', () => event(new WebSocket(ws + '/socket'), 'open', 'error'));
      await attempt('EventSource', () => event(new EventSource(site + '/events'), 'open', 'error'));
      await attempt('import()', () => import(site + '/module.js'));
      await attempt('importScripts', () => WorkerGlobalScope.prototype.importScripts.call(self, site + '/import-scripts.js'));
      await attempt('sendBeacon', () => { if (!navigator.sendBeacon(site + '/beacon', 'x')) throw 0; });
      await attempt('WebTransport', () => new WebTransport(site.replace('http', 'https') + '/transport').ready);
      await attempt('RTCPeerConnection', () => new RTCPeerConnection());
      await attempt('FontFace', () => new FontFace('x', 'url(' + site + '/font)').load());
    `),
  );
  const attempts = outcome.console.split('\n').filter((line) => / (blocked|REACHED)$/.test(line));
  expect(attempts).toHaveLength(13);
  expect(attempts.filter((line) => line.endsWith('REACHED'))).toEqual([]);
  // Give stragglers a moment. The server is the judge, not the program.
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(otherSite.hits.slice(before)).toEqual([]);
});

test('network access works only when it was switched on, and only encrypted', async ({ harness, run, otherSite }) => {
  await harness.context().route('https://api.example.test/**', (route) =>
    route.fulfill({ json: { answer: 42 }, headers: { 'Access-Control-Allow-Origin': '*' } }),
  );
  const code = `
    for (const url of ['https://api.example.test/data', '${otherSite.origin}/plain']) {
      try { console.log((await (await fetch(url)).json()).answer); } catch (error) { console.log(error.name); }
    }`;
  const before = otherSite.hits.length;
  const off = await run(program(code));
  expect(off.console).toBe('TypeError\nTypeError');
  const on = await run({ ...program(code), network: true });
  expect(on.console).toBe('42\nTypeError');
  expect(otherSite.hits.slice(before)).toEqual([]);
});

test('forged messages are checked like any others', async ({ run }) => {
  // Kernel and program share a realm, so a program can take over the channel by
  // patching built-ins. It must not gain anything from that.
  const outcome = await run(
    program(`
      const forged = [
        null, 7, 'stdout', [], { type: 'stdout', text: { toString: 1 } }, { type: 'unknown' },
        { type: 'phase', phase: 'authorizing' }, { type: 'progress', label: 'x', loaded: 1, total: 1 },
        { type: 'files', changes: [{ type: 'write', path: '/../outside', content: 'x' }, { type: 'delete', path: '/' }, { type: 'write', path: 'C:\\\\x', content: 'x' }] },
        { type: 'diagnostic', diagnostic: { path: '/../../x', line: 1, severity: 'error', message: 'x', source: 'x' } },
        { type: 'image', mime: 'text/html', bytes: new TextEncoder().encode('<script>alert(1)</scr' + 'ipt>') },
        { type: 'stdout', text: 'forged but harmless\\n', extra: 'dropped' },
      ];
      const { push } = Array.prototype;
      let armed = true;
      Array.prototype.push = function (...items) {
        if (armed && items[0]?.type === 'console') { armed = false; push.apply(this, forged); }
        return push.apply(this, items);
      };
      console.log('trigger');
      console.log('done', armed);
    `),
  );
  expect(outcome.console).toBe('trigger\ndone false');
  expect(outcome.stdout).toBe('forged but harmless\n');
  const kinds = outcome.events.map((event) => event.type);
  expect(kinds).not.toContain('files');
  expect(kinds).not.toContain('image');
  expect(kinds).not.toContain('diagnostic');
  expect(outcome.events.filter((event) => event.type === 'stdout')).toEqual([{ type: 'stdout', text: 'forged but harmless\n' }]);
  expect(outcome.result.reason).toBe('completed');
});

test('messages from elsewhere on the page are ignored', async ({ harness, run }) => {
  await run(program('console.log("the sandbox is connected now")'));
  const outcome = await harness.evaluate(async () => {
    const running = window.harness.run({
      runtime: 'javascript', entry: '/a.js',
      files: { '/a.js': 'await new Promise((r) => setTimeout(r, 150)); console.log("undisturbed");' },
    });
    const messages = [
      { duckcode: 'connect', version: 1 }, { type: 'crashed', run: 1, message: 'x' }, { type: 'end', exitCode: 1 },
      { type: 'killed', run: 1 }, [{ type: 'stdout', text: 'injected' }],
    ];
    for (let round = 0; round < 10; round++) {
      for (const message of messages) {
        window.postMessage(message, '*');
        for (const frame of document.querySelectorAll('iframe')) frame.contentWindow!.postMessage(message, '*', [new MessageChannel().port1]);
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return running;
  });
  expect(outcome.console).toBe('undisturbed');
  expect(outcome.stdout).toBe('');
  expect(outcome.result.reason).toBe('completed');
});

test('a sandbox page refuses to work without its sandbox', async ({ browser }) => {
  const context = await browser.newContext({ baseURL: HARNESS_URL });
  const page = await context.newPage();
  for (const name of ['runner', 'runner-net']) {
    await page.goto(`/sandbox/${name}.html`);
    await expect(page.locator('body')).toHaveText('This page only works inside DuckCode’s sandbox.');
  }
  // Also inside a frame of the same site that forgot the sandbox attribute.
  await page.goto('/');
  const answered = await page.evaluate(async () => {
    const frame = document.createElement('iframe');
    frame.src = './sandbox/runner.html';
    document.body.append(frame);
    await new Promise((resolve) => (frame.onload = resolve));
    const { port1, port2 } = new MessageChannel();
    const answer = new Promise((resolve) => (port1.onmessage = ({ data }) => resolve(data)));
    frame.contentWindow!.postMessage({ duckcode: 'connect', version: 1 }, '*', [port2]);
    return Promise.race([answer, new Promise((resolve) => setTimeout(resolve, 500, 'silence'))]);
  });
  expect(answered).toBe('silence');
  await context.close();
});

test('a program that disappears with its page is reported', async ({ harness, run }) => {
  test.setTimeout(30_000);
  const outcome = await harness.evaluate(async () => {
    const running = window.harness.run({ runtime: 'javascript', entry: '/a.js', files: { '/a.js': 'while (true) {}' } });
    await new Promise((resolve) => setTimeout(resolve, 500));
    for (const frame of document.querySelectorAll('iframe')) frame.remove();
    return running;
  });
  expect(outcome.result).toMatchObject({ exitCode: 139, reason: 'crashed' });
  expect(outcome.result.message).toContain('The sandbox crashed');
  // The next run gets a new page.
  expect((await run(program('console.log("back")'))).console).toBe('back');
});

test('the app page is protected by a policy of its own', async ({ harness, otherSite }) => {
  const policy = await harness.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(policy).toContain("; script-src 'self' 'wasm-unsafe-eval'; ");
  expect(policy).toContain("; object-src 'none'; ");
  const before = otherSite.hits.length;
  const results = await harness.evaluate(async (site) => {
    const attempt = async (action: () => unknown): Promise<string> => {
      // Code that Playwright evaluates directly is exempt from the policy.
      await new Promise((resolve) => setTimeout(resolve));
      try {
        await action();
        return 'reached';
      } catch {
        return 'blocked';
      }
    };
    return {
      eval: await attempt(() => (0, eval)('1')),
      fetch: await attempt(() => fetch(`${site}/app`)),
      inline: await attempt(() => {
        const script = document.createElement('script');
        script.textContent = 'window.injected = true';
        document.body.append(script);
        if (!('injected' in window)) throw new Error('not run');
      }),
    };
  }, otherSite.origin);
  expect(results).toEqual({ eval: 'blocked', fetch: 'blocked', inline: 'blocked' });
  expect(otherSite.hits.slice(before)).toEqual([]);
});
