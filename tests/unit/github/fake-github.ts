import { afterEach, beforeEach, expect, vi } from 'vitest';

/** Answers like GitHub does, from a repository described in a few lines. */

export const COMMIT = 'c'.repeat(40);

export interface FakeRepo {
  owner?: string;
  repo?: string;
  defaultBranch?: string;
  branches?: string[];
  tags?: string[];
  /** Text of the files. Trees are made from it. */
  files?: Record<string, string | Uint8Array>;
  /** Added to the tree as they are. */
  extra?: unknown[];
  /** More than this many entries, and a recursive list is cut. */
  treeLimit?: number;
}

export interface Call {
  url: URL;
  init: RequestInit;
}

type Handler = (call: Call, attempt: number) => Response | Promise<Response> | undefined;

const encoder = new TextEncoder();
const bytesOf = (content: string | Uint8Array): Uint8Array => (typeof content === 'string' ? encoder.encode(content) : content);

export const json = (value: unknown, init: ResponseInit = {}): Response => new Response(JSON.stringify(value), init);

export const blob = (path: string, size = 1, more: object = {}): object => ({
  path,
  mode: '100644',
  type: 'blob',
  sha: 'b'.repeat(40),
  size,
  ...more,
});

export class FakeGitHub {
  readonly calls: Call[] = [];
  readonly repo: Required<FakeRepo>;
  readonly #handlers: { pattern: RegExp; handler: Handler; attempts: number }[] = [];
  /** Folders by the hash made up for them. */
  readonly #folders = new Map<string, string>([[COMMIT, '']]);

  constructor(repo: FakeRepo = {}) {
    this.repo = {
      owner: 'octo',
      repo: 'demo',
      defaultBranch: 'main',
      branches: ['main'],
      tags: [],
      files: { 'README.md': '# Demo\n', 'src/app.ts': 'export {};\n' },
      extra: [],
      treeLimit: Infinity,
      ...repo,
    };
    vi.stubGlobal('fetch', (url: string, init: RequestInit = {}) => this.#fetch(url, init));
  }

  /** Answers the matching requests instead. Returning nothing gives the normal answer. */
  on(pattern: RegExp, handler: Handler): this {
    this.#handlers.push({ pattern, handler, attempts: 0 });
    return this;
  }

  asked(host: 'api' | 'raw'): string[] {
    return this.calls.filter(({ url }) => url.host.startsWith(host)).map(({ url }) => url.pathname + url.search);
  }

  async #fetch(address: string, init: RequestInit): Promise<Response> {
    const call = { url: new URL(address), init };
    this.calls.push(call);
    // Like a real request, it takes a moment and ends when it is stopped.
    await Promise.race([Promise.resolve().then(() => undefined), aborted(init.signal)]);
    for (const entry of this.#handlers) {
      if (!entry.pattern.test(address)) continue;
      const response = await Promise.race([entry.handler(call, ++entry.attempts), aborted(init.signal)]);
      if (response) return response;
    }
    return call.url.host === 'api.github.com' ? this.#api(call.url) : this.#raw(call.url);
  }

  #api(url: URL): Response {
    const { owner, repo, defaultBranch, branches, tags } = this.repo;
    const path = decodeURIComponent(url.pathname);
    const root = `/repos/${owner}/${repo}`;
    if (path === root) {
      return json({
        name: repo,
        owner: { login: owner },
        default_branch: defaultBranch,
        description: 'A demo',
        stargazers_count: 7,
        license: { spdx_id: 'MIT', name: 'MIT License' },
        size: 12,
        archived: false,
      });
    }
    const rest = path.startsWith(`${root}/`) ? path.slice(root.length + 1) : '';
    if (rest === 'branches') {
      const size = Number(url.searchParams.get('per_page'));
      const page = Number(url.searchParams.get('page'));
      const more = branches.length > size * page;
      return json(
        branches.slice(size * (page - 1), size * page).map((name) => ({ name, commit: { sha: COMMIT }, protected: false })),
        { headers: more ? { link: `<https://api.github.com/x?page=${page + 1}>; rel="next", <https://api.github.com/x>; rel="last"` } : {} },
      );
    }
    const like = /^git\/matching-refs\/(heads|tags)\/(.+)$/.exec(rest);
    if (like) {
      const names = like[1] === 'heads' ? branches : tags;
      return json(names.filter((name) => name.startsWith(like[2]!)).map((name) => ({ ref: `refs/${like[1]}/${name}`, object: { sha: COMMIT } })));
    }
    if (rest.startsWith('commits/')) {
      const name = rest.slice('commits/'.length);
      const exists = name === COMMIT || tags.includes(name) || branches.some((branch) => name === branch || name === `heads/${branch}`);
      return exists ? new Response(COMMIT) : json({ message: `No commit found for SHA: ${name}` }, { status: 422 });
    }
    if (rest.startsWith('git/trees/')) return this.#tree(rest.slice('git/trees/'.length), url.searchParams.has('recursive'));
    return json({ message: 'Not Found' }, { status: 404 });
  }

  #tree(sha: string, recursive: boolean): Response {
    const folder = this.#folders.get(sha);
    if (folder === undefined) return json({ message: 'Not Found' }, { status: 404 });
    const entries = new Map<string, unknown>();
    for (const [path, content] of Object.entries(this.repo.files)) {
      if (!path.startsWith(folder)) continue;
      const names = path.slice(folder.length).split('/');
      for (let depth = 1; depth < names.length && (recursive || depth === 1); depth++) {
        const name = names.slice(0, depth).join('/');
        entries.set(name, { path: name, mode: '040000', type: 'tree', sha: this.#hash(`${folder}${name}/`) });
      }
      if (recursive || names.length === 1) entries.set(names.join('/'), blob(names.join('/'), bytesOf(content).length));
    }
    const all = [...entries.values(), ...(folder === '' ? this.repo.extra : [])];
    return json({ sha, tree: all.slice(0, this.repo.treeLimit), truncated: all.length > this.repo.treeLimit });
  }

  #hash(folder: string): string {
    for (const [sha, known] of this.#folders) if (known === folder) return sha;
    const sha = this.#folders.size.toString(16).padStart(40, '0');
    this.#folders.set(sha, folder);
    return sha;
  }

  #raw(url: URL): Response {
    const start = `/${this.repo.owner}/${this.repo.repo}/${COMMIT}/`;
    const path = url.pathname.split('/').map(decodeURIComponent).join('/');
    const content = path.startsWith(start) ? this.repo.files[path.slice(start.length)] : undefined;
    return content === undefined ? new Response('404: Not Found', { status: 404 }) : new Response(bytesOf(content) as Uint8Array<ArrayBuffer>);
  }
}

function aborted(signal?: AbortSignal | null): Promise<never> {
  return new Promise((_, reject) => {
    if (signal?.aborted) reject(signal.reason);
    signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
}

/** Waits for a result while the clock runs much faster than usual. */
export async function soon<T>(work: Promise<T>): Promise<T> {
  let done = false;
  const finish = (): void => {
    done = true;
  };
  work.then(finish, finish);
  while (!done) await vi.advanceTimersByTimeAsync(200);
  return work;
}

/**
 * For every test: a clock that can be moved, and at the end a look at all
 * requests. None may carry anything about the user or go to another host.
 */
export function withFakeGitHub(): (repo?: FakeRepo) => FakeGitHub {
  let github: FakeGitHub | null = null;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: new Date('2026-05-04T12:00:00Z') });
  });
  afterEach(() => {
    for (const { url, init } of github?.calls ?? []) {
      expect(['https://api.github.com', 'https://raw.githubusercontent.com']).toContain(url.origin);
      expect(url.username + url.password).toBe('');
      expect(init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
      expect(init.method ?? 'GET').toBe('GET');
      expect(Object.keys(init.headers ?? {}).filter((name) => name !== 'Accept')).toEqual([]);
    }
    github = null;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  return (repo) => (github = new FakeGitHub(repo));
}
