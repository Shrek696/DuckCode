import { describe, expect, it } from 'vitest';
import { isOwner, isRefName, isRepoName } from '../../../src/github/address';
import { parseRepoUrl } from '../../../src/github';

const repo = { owner: 'octo', repo: 'demo' };

describe('addresses people paste', () => {
  it.each([
    'octo/demo',
    'octo/demo/',
    'octo/demo.git',
    'github.com/octo/demo',
    'www.github.com/octo/demo',
    'http://github.com/octo/demo',
    'https://github.com/octo/demo',
    'https://www.github.com/octo/demo',
    'HTTPS://GitHub.com/octo/demo',
    'https://github.com/octo/demo.git',
    'https://github.com/octo/demo///',
    'https://github.com/octo/demo?tab=readme-ov-file',
    'https://github.com/octo/demo#install',
    'https://github.com/octo/demo/?a=b/c#d/e',
    'git@github.com:octo/demo.git',
    'git@github.com:octo/demo',
    '  https://github.com/octo/demo\n',
  ])('reads %j', (input) => {
    expect(parseRepoUrl(input)).toEqual(repo);
  });

  it.each([
    ['https://github.com/octo/demo/tree/main', { ref: 'main' }],
    ['https://github.com/octo/demo/tree/main/', { ref: 'main' }],
    ['github.com/octo/demo/tree/main/src/lib', { ref: 'main', folder: 'src/lib' }],
    ['https://github.com/octo/demo/tree/main/src?plain=1#L3', { ref: 'main', folder: 'src' }],
    ['https://github.com/octo/demo/tree/v1.2.3', { ref: 'v1.2.3' }],
    ['https://github.com/octo/demo/tree/main/my%20folder/%23%3F%25', { ref: 'main', folder: 'my folder/#?%' }],
    ['https://github.com/octo/demo/tree/main/%C3%BCber', { ref: 'main', folder: 'über' }],
    ['https://github.com/octo/demo/tree/feature%2Fx/src', { ref: 'feature/x', folder: 'src' }],
    ['https://github.com/octo/demo/blob/main/README.md', { ref: 'main' }],
    ['https://github.com/octo/demo/blob/main/src/app.ts#L10-L20', { ref: 'main', folder: 'src' }],
  ])('reads %j', (input, more) => {
    expect(parseRepoUrl(input)).toEqual({ ...repo, ...more });
  });

  it.each(['a/b', 'A-1/x.y_z-1', 'old-/repo', 'a--b/repo', `${'a'.repeat(39)}/${'r'.repeat(100)}`, 'octo/.github'])('accepts the name %j', (input) => {
    expect(parseRepoUrl(input)).toEqual({ owner: input.split('/')[0], repo: input.split('/')[1] });
  });
});

describe('everything else', () => {
  it.each([
    '',
    ' ',
    '/',
    'octo',
    'github.com',
    'https://github.com/',
    'https://github.com/octo',
    'octo/demo/src',
    'octo/demo/tree/main',
    'git@github.com:octo/demo/tree/main',
    // Other places.
    'https://gitlab.com/octo/demo',
    'https://gist.github.com/octo/demo',
    'https://api.github.com/repos/octo/demo',
    'https://raw.githubusercontent.com/octo/demo/main/a.txt',
    'ftp://github.com/octo/demo',
    'file:///github.com/octo/demo',
    'javascript:alert(1)//github.com/octo/demo',
    'git@gitlab.com:octo/demo.git',
    // Look-alikes.
    'https://github.com.evil.example/octo/demo',
    'https://evil-github.com/octo/demo',
    'https://githubXcom/octo/demo',
    'https://github.co/octo/demo',
    'https://g\u0456thub.com/octo/demo',
    'https://\uff47ithub.com/octo/demo',
    'https://github.com./octo/demo',
    'https://github\u3002com/octo/demo',
    // Somebody else's host behind a familiar name, and the other way round.
    'https://github.com@evil.example/octo/demo',
    'https://github.com:pw@evil.example/octo/demo',
    'https://user@github.com/octo/demo',
    'https://user:token@github.com/octo/demo',
    'https://evil.example/https://github.com/octo/demo',
    'https://evil.example#github.com/octo/demo',
    'https://github.com\\@evil.example/octo/demo',
    'https:\\\\github.com\\octo\\demo',
    'https:///github.com/octo/demo',
    'https://github.com:8443/octo/demo',
    'https://git\nhub.com/octo/demo',
    'github.com/octo/demo\nevil',
    // Names GitHub doesn't give out.
    '-octo/demo',
    'oc_to/demo',
    'oc.to/demo',
    `${'a'.repeat(40)}/demo`,
    `octo/${'r'.repeat(101)}`,
    'octo/.',
    'octo/..',
    'octo/.git',
    'octo/demo.git.git',
    'octo/de mo',
    'octo/d%65mo',
    'octo/dem\u00f6',
    'https://github.com/octo//demo',
    // Other pages of a repository.
    'https://github.com/octo/demo/issues/1',
    'https://github.com/octo/demo/raw/main/a.txt',
    'https://github.com/octo/demo/tree',
    'https://github.com/octo/demo/blob',
    'https://github.com/octo/demo/blob/main',
    // Folders that climb, and text that isn't any.
    'https://github.com/octo/demo/tree/main/../x',
    'https://github.com/octo/demo/tree/main/%2e%2e/x',
    'https://github.com/octo/demo/tree/main/a%2F..%2Fb',
    'https://github.com/octo/demo/tree/main/./x',
    'https://github.com/octo/demo/tree/main//x',
    'https://github.com/octo/demo/tree/main/a%5Cb',
    'https://github.com/octo/demo/tree/main/%00',
    'https://github.com/octo/demo/tree/main/%E0%A4%A',
    'https://github.com/octo/demo/tree/main/\ud800',
    'https://github.com/octo/demo/tree/../../x',
    'https://github.com/octo/demo/tree/a..b',
    'https://github.com/octo/demo/tree/%20',
  ])('refuses %j', (input) => {
    expect(parseRepoUrl(input)).toBeNull();
  });

  it('refuses very long text quickly', () => {
    const start = performance.now();
    for (const text of ['/'.repeat(1e6), `a/${'/'.repeat(8000)}b`, `github.com/a/b/tree/${'x/'.repeat(4000)}`, 'github.com/'.repeat(700)]) {
      expect(parseRepoUrl(text)).toBeNull();
    }
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe('fuzz', () => {
  /** The same "random" numbers in every run, so that a failure can be repeated. */
  function random(seed: number): () => number {
    return () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
    };
  }

  const pieces = [
    ...['https://', 'http://', 'git@', 'www.', 'github.com', 'evil.example', '/', '//', ':', '@', '\\', '.', '..', '%2e%2e', '%2F', '%5c', '%00', '%'],
    ...['?', '#', ' ', '\n', '\t', '\0', '\u202e', '\ufeff', '\ud800', 'ü', '%C3%BC', 'octo', 'demo', '.git', 'tree', 'blob', 'main', 'feature', 'src', 'a.ts', '-', '_', '~'],
  ];

  it('never throws, and only lets clean names of github.com through', () => {
    const next = random(20260504);
    const pick = <T>(list: T[]): T => list[Math.floor(next() * list.length)]!;
    let accepted = 0;
    for (let round = 0; round < 60_000; round++) {
      let text = '';
      if (next() < 0.7) text = pick(['https://github.com/octo/demo', 'github.com/octo/demo/tree/main/src', 'octo/demo', 'git@github.com:octo/demo', 'https://github.com/octo/demo/blob/main/src/a.ts']);
      for (let count = Math.floor(next() * 6); count > 0; count--) {
        const at = Math.floor(next() * (text.length + 1));
        text = text.slice(0, at) + pick(pieces) + text.slice(at + (next() < 0.3 ? 1 : 0));
      }
      const found = parseRepoUrl(text);
      if (!found) continue;
      accepted++;
      const { owner, repo: name, ref, folder } = found;
      expect(isOwner(owner) && isRepoName(name), JSON.stringify(text)).toBe(true);
      if (ref !== undefined) expect(isRefName(ref), JSON.stringify(text)).toBe(true);
      if (folder !== undefined) expect(folder.split('/').some((part) => ['', '.', '..'].includes(part)) || /[\\\0\n\ud800\u202e]/.test(folder), JSON.stringify(text)).toBe(false);
      // A browser would go to the same place.
      if (/^https?:/i.test(text.trim())) {
        const url = new URL(text.trim());
        expect(['github.com', 'www.github.com'], JSON.stringify(text)).toContain(url.host);
        expect(url.username + url.password).toBe('');
        expect(url.pathname.split('/')[1]).toBe(owner);
      }
    }
    expect(accepted).toBeGreaterThan(5000);
  });
});
