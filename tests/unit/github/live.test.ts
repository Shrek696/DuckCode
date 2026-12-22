import { describe, expect, it } from 'vitest';
import { downloadImport, getRepo, listBranches, parseRepoUrl, planImport } from '../../../src/github';

/**
 * Talks to GitHub itself: DUCKCODE_LIVE=1 npx vitest run tests/unit/github/live.test.ts
 * It needs four of the 60 requests per hour that GitHub allows a network.
 */
describe.skipIf(process.env.DUCKCODE_LIVE !== '1')('GitHub itself', () => {
  it('imports a small repository', async () => {
    const ref = parseRepoUrl('https://github.com/octocat/Hello-World')!;
    const info = await getRepo(ref);
    expect(info).toMatchObject({ owner: 'octocat', repo: 'Hello-World', defaultBranch: 'master' });
    const branches = await listBranches(ref);
    expect(branches[0]).toBe('master');
    expect(branches).toContain('test');
    const plan = await planImport(ref, 'master');
    expect(plan.commit).toBe('7fd1a60b01f91b314f59955a4e4d4e80d8edf11d');
    const { files } = await downloadImport(plan, () => undefined);
    expect(files.map(({ path, content }) => [path, new TextDecoder().decode(content as Uint8Array)])).toEqual([['/README', 'Hello World!\n']]);
  }, 30_000);
});
