/**
 * The Content Security Policies of DuckCode, in one place.
 *
 * The build puts them into the pages (build/sandbox-pages.ts and
 * build/app-security.ts) and the security tests check them against real
 * browsers. docs/SECURITY.md explains what they do and don't guarantee.
 */

import { SITE_ORIGIN } from '../preview/site.ts';

export const SANDBOX_PAGES = ['runner', 'runner-net', 'preview', 'preview-net'] as const;
export type SandboxPage = (typeof SANDBOX_PAGES)[number];

type Policy = Record<string, string[]>;

/** Only hosts, never schemes alone: this page holds the user's projects. */
const APP_POLICY: Policy = {
  'default-src': ["'self'"],
  'script-src': ["'self'", "'wasm-unsafe-eval'"],
  // Monaco and xterm create style elements at run time.
  'style-src': ["'self'", "'unsafe-inline'"],
  'img-src': ["'self'", 'data:', 'blob:'],
  'font-src': ["'self'", 'data:'],
  'connect-src': [
    "'self'",
    'https://api.github.com',
    'https://raw.githubusercontent.com',
    'https://cdn.jsdelivr.net',
  ],
  'worker-src': ["'self'"],
  // Also stops a sandboxed page from navigating itself to another site.
  'frame-src': ["'self'"],
  'object-src': ["'none'"],
  'base-uri': ["'none'"],
  'form-action': ["'none'"],
};

/** Runs programs. Its only inline script is the host, pinned by its hash. */
const RUNNER_POLICY: Policy = {
  'default-src': ["'none'"],
  // Workers inherit this policy. Programs may use eval: they are untrusted anyway.
  'script-src': ['blob:', "'unsafe-eval'", "'wasm-unsafe-eval'"],
  'worker-src': ['blob:'],
  'connect-src': ["'none'"],
  'base-uri': ["'none'"],
  'form-action': ["'none'"],
};

/**
 * Shows web pages. The page inside is a srcdoc frame that inherits this policy,
 * so it has to allow what ordinary pages do inline. `frame-src 'none'` keeps the
 * inner page from navigating anywhere: srcdoc itself is exempt from it.
 */
const PREVIEW_POLICY: Policy = {
  'default-src': ["'none'"],
  'script-src': ["'unsafe-inline'", "'unsafe-eval'", "'wasm-unsafe-eval'", 'blob:', 'data:'],
  'style-src': ["'unsafe-inline'", 'blob:', 'data:'],
  'img-src': ['blob:', 'data:'],
  'media-src': ['blob:', 'data:'],
  'font-src': ['blob:', 'data:'],
  'connect-src': ['blob:', 'data:'],
  'worker-src': ['blob:', 'data:'],
  'frame-src': ["'none'"],
  'object-src': ["'none'"],
  // Not an address that exists: it only lets pages resolve relative addresses.
  'base-uri': [SITE_ORIGIN],
  'form-action': ["'none'"],
};

const WEB = ['https:', 'wss:'];

export function appPolicy(inlineScriptHashes: string[] = []): string {
  return serialize({
    ...APP_POLICY,
    'script-src': [...APP_POLICY['script-src']!, ...inlineScriptHashes],
  });
}

export function sandboxPolicy(page: SandboxPage, scriptHash: string): string {
  switch (page) {
    case 'runner':
      return serialize({ ...RUNNER_POLICY, 'script-src': [scriptHash, ...RUNNER_POLICY['script-src']!] });
    case 'runner-net':
      return serialize({
        ...RUNNER_POLICY,
        'script-src': [scriptHash, ...RUNNER_POLICY['script-src']!, 'https:'],
        'connect-src': WEB,
      });
    case 'preview':
      return serialize(PREVIEW_POLICY);
    case 'preview-net':
      return serialize({
        ...PREVIEW_POLICY,
        ...Object.fromEntries(
          ['script-src', 'style-src', 'img-src', 'media-src', 'font-src', 'worker-src'].map((name) => [
            name,
            [...PREVIEW_POLICY[name]!, 'https:'],
          ]),
        ),
        'connect-src': [...PREVIEW_POLICY['connect-src']!, ...WEB],
        'frame-src': ['https:'],
      });
  }
}

function serialize(policy: Policy): string {
  return Object.entries(policy)
    .map(([name, values]) => `${name} ${values.join(' ')}`)
    .join('; ');
}
