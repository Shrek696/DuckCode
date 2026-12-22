import type { Plugin } from 'vite';
import { appPolicy } from '../src/sandbox/policy.ts';
import { scriptHash } from './sandbox-pages.ts';

/**
 * Adds the Content Security Policy of the app itself to the production page.
 *
 * It is a meta tag because DuckCode has to work on hosts where nobody can set
 * headers. The development server is left alone: Vite's client needs eval and
 * inline scripts there.
 */
export function appSecurity(): Plugin {
  return {
    name: 'duckcode:app-security',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const hashes = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)]
          .map((match) => match[1]!)
          .filter((script) => script.trim() !== '')
          .map(scriptHash);
        return [
          {
            tag: 'meta',
            attrs: { 'http-equiv': 'Content-Security-Policy', content: appPolicy(hashes) },
            injectTo: 'head-prepend',
          },
          { tag: 'meta', attrs: { name: 'referrer', content: 'no-referrer' }, injectTo: 'head' },
        ];
      },
    },
  };
}
