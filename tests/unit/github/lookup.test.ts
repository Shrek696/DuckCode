import { describe, expect, it, vi } from 'vitest';
import { getRepo, listBranches, parseRepoUrl, planImport } from '../../../src/github';
import type { RepoRef } from '../../../src/github/types';
import { COMMIT, json, soon, withFakeGitHub } from './fake-github';

const fake = withFakeGitHub();
const octo = (): RepoRef => ({ owner: 'octo', repo: 'demo' });
const now = (): number => Date.now();

describe('getRepo', () => {
  it('describes a repository', async () => {
    const github = fake();
    expect(await getRepo(octo())).toEqual({
      owner: 'octo',
      repo: 'demo',
      description: 'A demo',
      defaultBranch: 'main',
      stars: 7,
      license: 'MIT',
      sizeKb: 12,
      archived: false,
    });
    expect(github.asked('api')).toEqual(['/repos/octo/demo']);
  });

  it('gets by without the parts that are only shown', async () => {
    fake().on(/demo$/, () =>
      json({ name: 'demo', owner: { login: 'octo' }, default_branch: 'main', description: 5, license: { spdx_id: 'NOASSERTION', name: 'Other' }, size: -1 }),
    );
    expect(await getRepo(octo())).toMatchObject({ description: null, license: 'Other', stars: 0, sizeKb: 0, archived: false });
  });

  it('goes on under the new name after a rename', async () => {
    const github = fake().on(/old\/name$/, () => json({ name: 'demo', owner: { login: 'octo' }, default_branch: 'main' }));
    const ref = { owner: 'old', repo: 'name' };
    expect(await getRepo(ref)).toMatchObject({ owner: 'octo', repo: 'demo' });
    await listBranches(ref);
    expect((await planImport(ref, 'main')).info).toMatchObject({ owner: 'octo', repo: 'demo' });
    expect(github.asked('api').slice(1).every((path) => path.startsWith('/repos/octo/demo/'))).toBe(true);
  });

  it('says that a private or missing repository can’t be found', async () => {
    fake().on(/demo$/, () => json({ message: 'Not Found' }, { status: 404 }));
    await expect(getRepo(octo())).rejects.toMatchObject({
      name: 'GitHubError',
      code: 'not-found',
      message: 'There is no public repository octo/demo. Check the spelling. Private repositories can’t be imported.',
    });
  });

  it.each([403, 451])('tells a blocked repository (%i) from a rate limit', async (status) => {
    fake().on(/demo$/, () =>
      json({ message: 'Repository access blocked' }, { status, headers: { 'x-ratelimit-remaining': '41', 'x-ratelimit-reset': String(now() / 1000 + 60) } }),
    );
    await expect(getRepo(octo())).rejects.toMatchObject({ code: 'not-found', message: expect.stringContaining('blocked') });
  });

  it.each([
    ['not JSON', () => new Response('<html>Log in to the school network</html>')],
    ['nothing', () => new Response(null)],
    ['a list', () => json([])],
    ['null', () => json(null)],
    ['no owner', () => json({ name: 'demo', default_branch: 'main' })],
    ['an owner that climbs', () => json({ name: 'demo', owner: { login: '../x' }, default_branch: 'main' })],
    ['a repository that climbs', () => json({ name: '..', owner: { login: 'octo' }, default_branch: 'main' })],
    ['a strange branch', () => json({ name: 'demo', owner: { login: 'octo' }, default_branch: '../../x' })],
  ])('doesn’t accept %s as an answer', async (_, answer) => {
    fake().on(/demo$/, answer);
    await expect(getRepo(octo())).rejects.toMatchObject({ code: 'unexpected' });
  });

  it('doesn’t follow GitHub to another website', async () => {
    fake().on(/demo$/, () => {
      const response = json({});
      Object.defineProperty(response, 'url', { value: 'https://evil.example/repos/octo/demo' });
      return response;
    });
    await expect(getRepo(octo())).rejects.toMatchObject({ code: 'unexpected', message: expect.stringContaining('another website') });
  });
});

describe('limits, outages and stopping', () => {
  const reset = String(Date.parse('2026-05-04T12:30:00Z') / 1000);

  it.each([
    [403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset }, '', '2026-05-04T12:30:00Z'],
    [403, { 'x-ratelimit-reset': reset }, '', '2026-05-04T12:30:00Z'],
    [429, { 'x-ratelimit-reset': reset }, '', '2026-05-04T12:30:00Z'],
    [403, { 'retry-after': '90', 'x-ratelimit-remaining': '12', 'x-ratelimit-reset': reset }, '', '2026-05-04T12:01:30Z'],
    [429, { 'retry-after': 'Mon, 04 May 2026 12:05:00 GMT' }, '', '2026-05-04T12:05:00Z'],
    [403, {}, 'You have exceeded a secondary rate limit.', '2026-05-04T12:01:00Z'],
    [429, { 'retry-after': 'soon', 'x-ratelimit-reset': '12' }, '', '2026-05-04T12:01:00Z'],
    [429, { 'x-ratelimit-reset': '99999999999999' }, '', '2026-05-04T12:01:00Z'],
  ])('says when a limit ends: %i %j %s', async (status, headers, message, time) => {
    const github = fake().on(/demo$/, () => json({ message }, { status, headers: headers as Record<string, string> }));
    const error = await getRepo(octo()).catch((problem: unknown) => problem);
    expect(error).toMatchObject({ code: 'rate-limited', retryAt: new Date(time) });
    expect(github.calls).toHaveLength(1);
  });

  it('asks again after a hiccup', async () => {
    const github = fake().on(/demo$/, (_, attempt) => {
      if (attempt === 1) throw new TypeError('Failed to fetch');
      return attempt === 2 ? new Response('', { status: 502 }) : undefined;
    });
    expect(await soon(getRepo(octo()))).toMatchObject({ repo: 'demo' });
    expect(github.calls).toHaveLength(3);
  });

  it('gives up after four attempts', async () => {
    const github = fake().on(/demo$/, () => new Response('', { status: 503 }));
    await expect(soon(getRepo(octo()))).rejects.toMatchObject({ code: 'unexpected', message: expect.stringContaining('503') });
    expect(github.calls).toHaveLength(4);
  });

  it('names the host that can’t be reached', async () => {
    fake().on(/demo$/, () => Promise.reject(new TypeError('Failed to fetch')));
    await expect(soon(getRepo(octo()))).rejects.toMatchObject({ code: 'network', message: expect.stringContaining('can’t reach api.github.com') });
  });

  it('doesn’t even try without a connection', async () => {
    const github = fake();
    vi.stubGlobal('navigator', { onLine: false });
    await expect(getRepo(octo())).rejects.toMatchObject({ code: 'network', message: 'You are offline. Connect to the internet and try again.' });
    expect(github.calls).toHaveLength(0);
  });

  it('gives up on a connection that says nothing', async () => {
    const github = fake().on(/demo$/, () => new Promise<Response>(() => undefined));
    await expect(soon(getRepo(octo()))).rejects.toMatchObject({ code: 'network' });
    expect(github.calls).toHaveLength(4);
  });

  it('can be stopped before, during and between requests', async () => {
    await expect(getRepo(octo(), AbortSignal.abort())).rejects.toMatchObject({ code: 'aborted' });

    const during = new AbortController();
    fake().on(/demo$/, () => new Promise<Response>(() => undefined));
    const waiting = getRepo(octo(), during.signal);
    setTimeout(() => during.abort(), 1000);
    await expect(soon(waiting)).rejects.toMatchObject({ code: 'aborted' });

    const between = new AbortController();
    const github = fake().on(/demo$/, () => {
      setTimeout(() => between.abort(), 10);
      return new Response('', { status: 500 });
    });
    await expect(soon(getRepo(octo(), between.signal))).rejects.toMatchObject({ code: 'aborted' });
    expect(github.calls).toHaveLength(1);
  });
});

describe('listBranches', () => {
  it('puts the default branch first', async () => {
    const github = fake({ branches: ['dev', 'feature/x', 'main'] });
    const ref = octo();
    await getRepo(ref);
    expect(await listBranches(ref)).toEqual(['main', 'dev', 'feature/x']);
    expect(github.asked('api')).toEqual(['/repos/octo/demo', '/repos/octo/demo/branches?per_page=100&page=1']);
  });

  it('reads several pages, but not all of a very long list', async () => {
    const many = (count: number): string[] => Array.from({ length: count }, (_, index) => `b${index}`);
    fake({ branches: [...many(149), 'main'] });
    expect(await listBranches(octo())).toHaveLength(150);

    const github = fake({ branches: [...many(1000), 'main'] });
    const branches = await listBranches(octo());
    expect(branches).toHaveLength(301);
    expect(branches[0]).toBe('main');
    expect(github.asked('api')).toHaveLength(4);
  });

  it('knows no branches in an empty repository', async () => {
    fake({ branches: [] });
    expect(await listBranches(octo())).toEqual([]);
  });

  it('leaves out names that no branch can have, and refuses other answers', async () => {
    fake().on(/branches/, () => json([{ name: 'ok' }, { name: '../../../user' }, { name: 'a b' }, { name: '' }]));
    expect(await listBranches(octo())).toEqual(['main', 'ok']);
    for (const answer of [{}, null, [5], [{ name: 5 }], 'main']) {
      fake().on(/branches/, () => json(answer));
      await expect(listBranches(octo())).rejects.toMatchObject({ code: 'unexpected' });
    }
  });
});

describe('links to a branch and a folder', () => {
  const branches = ['main', 'feature', 'fix/a/b', 'topic/x'];

  /** The calls of the interface, in its order. */
  async function open(address: string, repo: Parameters<typeof fake>[0]) {
    const github = fake({ files: { 'src/lib/a.ts': 'a', 'x/src/b.ts': 'b', 'b.txt': 'b' }, ...repo });
    const ref = parseRepoUrl(`https://github.com/octo/demo/${address}`)!;
    const info = await getRepo(ref);
    await listBranches(ref);
    const start = ref.ref ?? info.defaultBranch;
    return { github, ref, start, plan: await planImport(ref, start) };
  }

  it.each([
    ['tree/main', 'main', null],
    ['tree/feature/x/src', 'feature', 'x/src'],
    ['tree/topic/x/src/lib', 'topic/x', 'src/lib'],
    ['tree/topic%2Fx/src/lib', 'topic/x', 'src/lib'],
    ['tree/topic/x', 'topic/x', null],
    ['tree/fix/a/b/src', 'fix/a/b', 'src'],
    ['blob/topic/x/src/lib/a.ts', 'topic/x', 'src/lib'],
    ['blob/topic/x/b.txt', 'topic/x', null],
  ])('splits %s', async (address, branch, folder) => {
    const { ref, start, plan, github } = await open(address, { branches });
    expect([start, ref.folder ?? null]).toEqual([branch, folder]);
    expect(plan).toMatchObject({ ref: branch, folder, commit: COMMIT });
    expect(github.asked('api')).toHaveLength(4);
  });

  it('finds a branch that is not in the shortened list', async () => {
    const many = Array.from({ length: 400 }, (_, index) => `b${index}`);
    const { start, plan, github } = await open('tree/topic/x/src/lib', { branches: ['main', ...many, 'topic/x', 'topic/xy'] });
    expect([start, plan.folder]).toEqual(['topic/x', 'src/lib']);
    expect(github.asked('api')).toContain('/repos/octo/demo/git/matching-refs/heads/topic/x');
  });

  it('finds tags', async () => {
    const tags = ['v1.0', 'release/2', 'release/20'];
    expect((await open('tree/v1.0/src', { tags })).plan).toMatchObject({ ref: 'v1.0', folder: 'src' });
    expect((await open('tree/release/2/src', { tags })).plan).toMatchObject({ ref: 'release/2', folder: 'src' });
  });

  it('takes a commit as it is', async () => {
    const { plan, github } = await open(`tree/${COMMIT}/src/lib`, {});
    expect(plan).toMatchObject({ ref: COMMIT, commit: COMMIT, folder: 'src/lib' });
    expect(github.asked('api')).toHaveLength(4);
  });

  it('keeps the folder when another branch is chosen', async () => {
    const { ref } = await open('tree/topic/x/src/lib', { branches });
    expect(await planImport(ref, 'main')).toMatchObject({ ref: 'main', folder: 'src/lib' });
  });

  it('splits by the branch given, even without a list of branches', async () => {
    fake({ branches, files: { 'src/lib/a.ts': 'a' } });
    const ref = parseRepoUrl('github.com/octo/demo/tree/topic/x/src')!;
    expect(await planImport(ref, 'topic/x')).toMatchObject({ ref: 'topic/x', folder: 'src' });
  });

  it('says what is missing', async () => {
    await expect(open('tree/nowhere/src', { branches })).rejects.toMatchObject({
      code: 'not-found',
      message: 'octo/demo has no branch “nowhere”. Choose another one, or check the address.',
    });
    await expect(open('tree/main/nowhere', { branches })).rejects.toMatchObject({
      code: 'not-found',
      message: 'There is no folder “nowhere” on “main”. Choose another branch, or check the address.',
    });
  });
});
