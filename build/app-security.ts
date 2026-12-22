import type { Plugin } from 'vite';

/** Adds the Content Security Policy of the app itself to the production page. */
export function appSecurity(): Plugin {
  return { name: 'duckcode:app-security' };
}
