import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { SANDBOX_PAGES, sandboxPolicy, type SandboxPage } from '../src/sandbox/policy.ts';
import { bundleScript, SANDBOX_SUFFIX } from './bundle.ts';

const root = fileURLToPath(new URL('../src/sandbox/', import.meta.url));
const SCRIPTS: Record<SandboxPage, string> = {
  runner: `${root}runner/host.ts`,
  'runner-net': `${root}runner/host.ts`,
  preview: `${root}preview/host.ts`,
  'preview-net': `${root}preview/host.ts`,
};

/** The runner shows nothing, and its policy wouldn't allow a style anyway. */
const PREVIEW_STYLE = `
<style>html,body{margin:0;height:100%;overflow:hidden}iframe{position:absolute;inset:0;width:100%;height:100%;border:0}</style>`;

const PAGE_URL = new RegExp(`/sandbox/(${SANDBOX_PAGES.join('|')})\\.html$`);

/**
 * Two jobs:
 *  - serves and emits `sandbox/*.html`, each with its policy and inline script;
 *  - makes `import source from './worker.ts?sandbox'` return the bundled worker
 *    as text, which is how the app hands engine code to the sandbox.
 *
 * Both work the same way in development and in the build, so what the tests
 * check is what users get.
 */
export function sandboxPages(): Plugin {
  let minify = false;
  return {
    name: 'duckcode:sandbox-pages',

    configResolved(config) {
      minify = config.command === 'build';
    },

    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const page = PAGE_URL.exec((request.url ?? '').split('?')[0]!)?.[1] as SandboxPage | undefined;
        if (!page) return next();
        renderPage(page, false).then((html) => {
          response.setHeader('Content-Type', 'text/html; charset=utf-8');
          response.setHeader('Cache-Control', 'no-store');
          response.end(html);
        }, next);
      });
    },

    async resolveId(id, importer) {
      if (!id.endsWith(SANDBOX_SUFFIX)) return null;
      const target = await this.resolve(id.slice(0, -SANDBOX_SUFFIX.length), importer, { skipSelf: true });
      return target && `${target.id}${SANDBOX_SUFFIX}`;
    },

    async load(id) {
      if (!id.endsWith(SANDBOX_SUFFIX)) return null;
      const { code, files } = await bundleScript(id.slice(0, -SANDBOX_SUFFIX.length), minify);
      for (const file of files) this.addWatchFile(file);
      return { code: `export default ${JSON.stringify(code)};`, moduleType: 'js' };
    },

    async generateBundle() {
      for (const page of SANDBOX_PAGES) {
        const source = await renderPage(page, minify);
        this.emitFile({ type: 'asset', fileName: `sandbox/${page}.html`, source });
      }
    },
  };
}

async function renderPage(page: SandboxPage, minify: boolean): Promise<string> {
  const { code } = await bundleScript(SCRIPTS[page], minify);
  const script = code.replace(/<\/(script)/gi, '<\\/$1').trim();
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${sandboxPolicy(page, scriptHash(script))}">
<meta name="referrer" content="no-referrer">
<title>DuckCode sandbox</title>${page.startsWith('preview') ? PREVIEW_STYLE : ''}
</head>
<body><script>${script}</script></body>
</html>
`;
}

export function scriptHash(script: string): string {
  return `'sha256-${createHash('sha256').update(script).digest('base64')}'`;
}
