import { describe, expect, it } from 'vitest';
import { downloadImport, parseRepoUrl, planImport } from '../../../src/github';
import type { ImportPlan, ImportProgress, RepoRef } from '../../../src/github/types';
import { blob, COMMIT, type FakeRepo, json, soon, withFakeGitHub } from './fake-github';

const fake = withFakeGitHub();
const octo = (folder?: string): RepoRef => ({ owner: 'octo', repo: 'demo', ...(folder && { ref: 'main', folder }) });
const MB = 1024 * 1024;
const text = (content: unknown): string => new TextDecoder().decode(content as Uint8Array);

function plan(repo: FakeRepo, folder?: string): Promise<ImportPlan> {
  fake(repo);
  return soon(planImport(octo(folder), 'main'));
}

const reasons = ({ skipped }: ImportPlan): Record<string, string> => Object.fromEntries(skipped.map(({ path, reason }) => [path, reason]));

describe('planImport', () => {
  it('lists the files at the commit of the branch', async () => {
    const github = fake();
    const result = await planImport(octo(), 'main');
    expect(result).toMatchObject({ ref: 'main', commit: COMMIT, folder: null, totalBytes: 18, skipped: [], info: { repo: 'demo' } });
    expect(result.files.map(({ path, size }) => [path, size])).toEqual([['README.md', 7], ['src/app.ts', 11]]);
    expect(github.asked('api')).toEqual([
      '/repos/octo/demo',
      '/repos/octo/demo/commits/heads/main',
      `/repos/octo/demo/git/trees/${COMMIT}?recursive=1`,
    ]);
    expect(github.asked('raw')).toEqual([]);
  });

  it('keeps to the folder', async () => {
    const files = { 'a.txt': 'a', 'src/a.ts': 'a', 'src/deep/b.ts': 'b', 'src2/c.ts': 'c', src3: 'd' };
    expect((await plan({ files }, 'src')).files.map(({ path }) => path)).toEqual(['src/a.ts', 'src/deep/b.ts']);
  });

  it('leaves out what can’t be a file, and says why', async () => {
    const result = await plan({
      files: { 'ok.txt': 'ok' },
      extra: [
        { path: 'vendor/lib', mode: '160000', type: 'commit', sha: 'd'.repeat(40) },
        blob('link', 9, { mode: '120000' }),
        blob('video.mp4', 64 * MB + 1),
        blob('ok.txt', 3),
        blob('ok.txt/inside', 3),
      ],
    });
    expect(result.files.map(({ path }) => path)).toEqual(['ok.txt']);
    expect(result.skipped).toEqual([
      { path: 'vendor/lib', reason: 'A submodule, which is a link to another repository.' },
      { path: 'link', reason: 'A symbolic link, which DuckCode can’t follow.' },
      { path: 'video.mp4', reason: 'Larger than 64 MB.' },
      { path: 'ok.txt', reason: 'Another file has the same path.' },
      { path: 'ok.txt/inside', reason: 'A file has the same path as its folder.' },
    ]);
  });

  it('refuses every hostile path', async () => {
    const hostile = [
      '../up', 'a/../../up', '/etc/passwd', 'C:/Windows/x', 'a\\b', '..\\up', 'a//b', './a', 'a/./b', '', 'a\0b', 'a\nb',
      'gpj.\u202eexe', '\ufeffx', 'broken\ufffd', 'half\ud800', ' space', 'x'.repeat(201), `${'d/'.repeat(41)}f`, `${'long/'.repeat(500)}f`,
    ];
    const result = await plan({ files: { 'ok.txt': 'ok' }, extra: hostile.map((path) => blob(path)) });
    expect(result.files.map(({ path }) => path)).toEqual(['ok.txt']);
    expect(result.skipped.map(({ path }) => path)).toEqual(hostile);
    for (const { reason } of result.skipped) expect(reason).toMatch(/^[A-Z].+\.$/);
  });

  it('brings accents to one form, and notices when two names become one', async () => {
    const result = await plan({ files: { 'u\u0308ber/a.txt': 'a', 'u\u0308ber/e\u0301.txt': 'b' }, extra: [blob('über/é.txt')] }, 'über');
    expect(result.files.map(({ path }) => path)).toEqual(['u\u0308ber/a.txt', 'u\u0308ber/e\u0301.txt']);
    expect(result.skipped).toHaveLength(1);
    expect((await downloadImport(result, () => undefined)).files.map(({ path }) => path)).toEqual(['/a.txt', '/é.txt']);
  });

  it('refuses too many files and names a folder that fits', async () => {
    const extra = [
      ...Array.from({ length: 5001 }, (_, index) => blob(`big/${index}`)),
      ...Array.from({ length: 30 }, (_, index) => blob(`my docs/${index}`)),
      blob('small/1'),
    ];
    await expect(plan({ files: {}, extra })).rejects.toMatchObject({
      code: 'too-large',
      message:
        'This repository has 5,032 files, and DuckCode imports up to 5,000. Paste the address of one folder instead, such as github.com/octo/demo/tree/main/my%20docs.',
    });
    expect(parseRepoUrl('github.com/octo/demo/tree/main/my%20docs')).toMatchObject({ folder: 'my docs' });
    expect((await plan({ files: {}, extra: extra.slice(1, 5001) })).files).toHaveLength(5000);
  });

  it('refuses more than 100 MB', async () => {
    const extra = [blob('a/1', 60 * MB), blob('b/1', 40 * MB + 1)];
    await expect(plan({ files: {}, extra })).rejects.toMatchObject({ code: 'too-large', message: expect.stringContaining('holds 101 MB, and DuckCode imports up to 100 MB') });
    await expect(plan({ files: {}, extra: [blob('a/1', 60 * MB), blob('a/2', 60 * MB)] }, 'a')).rejects.toMatchObject({
      message: 'This folder holds 120 MB, and DuckCode imports up to 100 MB. Open the folder you need on GitHub and paste its address instead.',
    });
    expect((await plan({ files: {}, extra: [blob('a/1', 60 * MB), blob('b/1', 40 * MB)] })).totalBytes).toBe(100 * MB);
  });

  it('finds a folder in a repository that is too large to list', async () => {
    const files = { '1': '', '2': '', '3': '', '4': '', 'a/x': '', 'a/b/one': '1', 'a/b/c/two': '22' };
    await expect(plan({ files, treeLimit: 6 })).rejects.toMatchObject({ code: 'too-large', message: expect.stringContaining('paste its address') });
    const github = fake({ files, treeLimit: 6 });
    const result = await planImport(octo('a/b'), 'main');
    expect(result.files.map(({ path, size }) => [path, size])).toEqual([['a/b/one', 1], ['a/b/c/two', 2]]);
    expect(github.asked('api').filter((path) => path.includes('/trees/'))).toHaveLength(4);
    await expect(plan({ files, treeLimit: 6 }, 'a/nowhere')).rejects.toMatchObject({ code: 'not-found' });
    await expect(plan({ files, treeLimit: 1 }, 'a')).rejects.toMatchObject({ code: 'too-large' });
  });

  it('says when there is nothing to import', async () => {
    await expect(plan({ files: {} })).rejects.toMatchObject({ code: 'empty' });
    const github = fake().on(/commits/, () => json({ message: 'Git Repository is empty.' }, { status: 409 }));
    await expect(planImport(octo(), 'main')).rejects.toMatchObject({ code: 'empty', message: 'This repository is empty. Choose one that has files in it.' });
    expect(github.calls).toHaveLength(2);
    // With a reason for each file, the list says more than an error.
    expect(await plan({ files: {}, extra: [blob('../x')] })).toMatchObject({ files: [], totalBytes: 0, skipped: [{ path: '../x' }] });
  });

  it.each([
    ['no list', { truncated: false }],
    ['no word about its end', { tree: [] }],
    ['an entry that is text', { tree: ['a'], truncated: false }],
    ['a path that is a number', { tree: [blob(5 as never)], truncated: false }],
    ['a size that is text', { tree: [blob('a', '5' as never)], truncated: false }],
    ['a negative size', { tree: [blob('a', -5)], truncated: false }],
    ['a size with a fraction', { tree: [blob('a', 1.5)], truncated: false }],
    ['a file without a size', { tree: [blob('a', undefined, { size: undefined })], truncated: false }],
    ['a strange hash', { tree: [blob('a', 1, { sha: '../../x' })], truncated: false }],
    ['a new kind of entry', { tree: [blob('a', 1, { type: 'portal' })], truncated: false }],
  ])('doesn’t accept a tree with %s', async (_, answer) => {
    fake().on(/trees/, () => json(answer));
    await expect(planImport(octo(), 'main')).rejects.toMatchObject({ code: 'unexpected' });
  });

  it('doesn’t accept a commit that is none, or ask for a branch that can’t exist', async () => {
    fake().on(/commits/, () => new Response('<html>'));
    await expect(planImport(octo(), 'main')).rejects.toMatchObject({ code: 'unexpected' });
    const github = fake();
    await expect(planImport(octo(), '../../../user')).rejects.toMatchObject({ code: 'not-found' });
    expect(github.asked('api')).toEqual(['/repos/octo/demo']);
  });

  it('prefers a branch over a tag with the same name, and encodes both', async () => {
    const github = fake({ branches: ['main', 'fix#1/100%'], tags: ['fix#1/100%'] });
    await planImport(octo(), 'fix#1/100%');
    expect(github.asked('api')[1]).toBe('/repos/octo/demo/commits/heads/fix%231/100%25');
  });
});

describe('Git LFS', () => {
  const pointer = (size: number): string => `version https://git-lfs.github.com/spec/v1\noid sha256:${'a'.repeat(64)}\nsize ${size}\n`;
  const settings = '*.png filter=lfs diff=lfs merge=lfs -text\n';

  it('leaves out files that are only pointers', async () => {
    const result = await plan({ files: { '.gitattributes': settings, 'a.png': pointer(5_000_000), 'b.png': pointer(7), 'notes.txt': 'x'.repeat(130) } });
    expect(result.files.map(({ path }) => path)).toEqual(['.gitattributes', 'notes.txt']);
    expect(result.totalBytes).toBe(settings.length + 130);
    expect(Object.keys(reasons(result)).sort()).toEqual(['a.png', 'b.png']);
    expect(reasons(result)['a.png']).toBe('Kept in Git LFS, which DuckCode can’t download from.');
  });

  it('finds the settings above the folder, also in a very large repository', async () => {
    const files = { '.gitattributes': settings, 'x/.gitattributes': '', 'art/a.png': pointer(5000), 'art/b.txt': 'b' };
    for (const treeLimit of [Infinity, 5]) {
      const result = await plan({ files, treeLimit }, 'art');
      expect(result.files.map(({ path }) => path)).toEqual(['art/b.txt']);
      expect(result.skipped).toHaveLength(1);
    }
  });

  it('reads nothing in repositories without it', async () => {
    const github = fake({ files: { 'notes.txt': pointer(5000), 'a.txt': 'a' } });
    expect((await planImport(octo(), 'main')).files).toHaveLength(2);
    expect(github.asked('raw')).toEqual([]);
  });
});

describe('downloadImport', () => {
  async function download(repo: FakeRepo, folder?: string) {
    const github = fake(repo);
    const steps: ImportProgress[] = [];
    const result = await planImport(octo(folder), 'main');
    const snapshot = await soon(downloadImport(result, (progress) => steps.push(progress)));
    return { github, steps, snapshot, plan: result };
  }

  it('returns bytes and folders, with the folder as the root', async () => {
    const image = new Uint8Array([0x89, 0x50, 0, 255]);
    const { snapshot, steps, github } = await download({ files: { 'x.txt': 'x', 'src/a.ts': 'äöü', 'src/img/logo.png': image, 'src/img/empty': '' } }, 'src');
    expect(snapshot.files.map(({ path }) => path)).toEqual(['/a.ts', '/img/logo.png', '/img/empty']);
    expect(snapshot.dirs).toEqual(['/img']);
    expect(snapshot.files.every(({ content }) => content instanceof Uint8Array)).toBe(true);
    expect(text(snapshot.files[0]!.content)).toBe('äöü');
    expect(snapshot.files[1]!.content).toEqual(image);
    expect(steps[0]).toEqual({ filesDone: 0, filesTotal: 3, bytesDone: 0, bytesTotal: 10 });
    expect(steps.at(-1)).toEqual({ filesDone: 3, filesTotal: 3, bytesDone: 10, bytesTotal: 10 });
    // There is nothing to fetch for an empty file.
    expect(github.asked('raw')).toHaveLength(2);
  });

  it('asks for files with any name by their commit', async () => {
    const names = ['a b.txt', 'c#.txt', 'q?.txt', '100%.txt', '%2e%2e', 'grün/日本.txt', 'a+b&c=d;e,f@g:h.txt', '[id]/$x.tsx', "it's (1)!.md", '🦆.txt'];
    const { snapshot, github } = await download({ files: Object.fromEntries(names.map((name) => [name, `content of ${name}`])) });
    expect(snapshot.files.map(({ path, content }) => [path, text(content)])).toEqual(names.map((name) => [`/${name}`, `content of ${name}`]));
    expect(github.asked('raw')).toContain(`/octo/demo/${COMMIT}/c%23.txt`);
    expect(github.asked('raw')).toContain(`/octo/demo/${COMMIT}/%252e%252e`);
    expect(github.calls.every(({ url }) => url.search === '' || url.host === 'api.github.com')).toBe(true);
  });

  it('keeps eight requests going, never more', async () => {
    const github = fake({ files: Object.fromEntries(Array.from({ length: 50 }, (_, index) => [`f${index}`, 'x'])) });
    const result = await planImport(octo(), 'main');
    let open = 0;
    let most = 0;
    github.on(/raw\./, async () => {
      most = Math.max(most, ++open);
      await new Promise((resolve) => setTimeout(resolve, 100));
      open--;
      return new Response('x');
    });
    expect((await soon(downloadImport(result, () => undefined))).files).toHaveLength(50);
    expect(most).toBe(8);
  });

  it('tries again when a file fails or arrives damaged, and counts it once', async () => {
    const github = fake({ files: { 'a.txt': 'hello', 'b.txt': 'world' } });
    const result = await planImport(octo(), 'main');
    github.on(/a\.txt/, (_, attempt) => {
      if (attempt === 1) return new Response('hel');
      if (attempt === 2) return new Response('hello, and more');
      if (attempt === 3) return new Response('', { status: 429, headers: { 'retry-after': '2' } });
      return undefined;
    });
    const steps: ImportProgress[] = [];
    const { files } = await soon(downloadImport(result, (progress) => steps.push(progress)));
    expect(files.map(({ content }) => text(content))).toEqual(['hello', 'world']);
    expect(steps.at(-1)).toMatchObject({ filesDone: 2, bytesDone: 10 });
    expect(steps.every(({ bytesDone }) => bytesDone >= 0 && bytesDone <= 10)).toBe(true);
    expect(github.asked('raw')).toHaveLength(5);
  });

  it.each([
    ['is never complete', () => new Response('hel'), 'unexpected', 4],
    ['is too long every time', () => new Response('x'.repeat(1000)), 'unexpected', 4],
    ['is gone', () => new Response('404: Not Found', { status: 404 }), 'not-found', 1],
    ['is refused', () => new Response('', { status: 400 }), 'unexpected', 1],
    ['has to wait too long', () => new Response('', { status: 429, headers: { 'retry-after': '600' } }), 'rate-limited', 1],
    ['is slowed down for good', () => new Response('', { status: 429 }), 'rate-limited', 4],
    ['can’t be reached', () => Promise.reject(new TypeError('Failed to fetch')), 'network', 4],
  ])('fails as a whole when a file %s', async (_, answer, code, attempts) => {
    const github = fake({ files: { 'a.txt': 'hello', 'b.txt': 'world' } });
    const result = await planImport(octo(), 'main');
    github.on(/a\.txt/, answer);
    await expect(soon(downloadImport(result, () => undefined))).rejects.toMatchObject({ name: 'GitHubError', code });
    expect(github.asked('raw').filter((path) => path.endsWith('a.txt'))).toHaveLength(attempts);
  });

  it('stops everything at once', async () => {
    const files = Object.fromEntries(Array.from({ length: 40 }, (_, index) => [`f${index}`, 'x']));
    for (const stopAt of [0, 1, 17, 39, 40]) {
      const github = fake({ files });
      const result = await planImport(octo(), 'main');
      const controller = new AbortController();
      github.on(/raw\./, async () => {
        await new Promise((resolve) => setTimeout(resolve, 60));
        return new Response('x');
      });
      const work = downloadImport(result, ({ filesDone }) => filesDone >= stopAt && controller.abort(), controller.signal);
      await expect(soon(work)).rejects.toMatchObject({ code: 'aborted' });
      const asked = github.calls.length;
      await new Promise((resolve) => setImmediate(resolve));
      expect(github.calls).toHaveLength(asked);
    }
  });

  it('checks the paths of a plan again', async () => {
    const github = fake();
    const result = await planImport(octo(), 'main');
    result.files.push({ path: '../../evil', sha: 'b'.repeat(40), size: 1 });
    await expect(downloadImport(result, () => undefined)).rejects.toMatchObject({ code: 'unexpected' });
    expect(github.asked('raw')).toEqual([]);
  });
});
