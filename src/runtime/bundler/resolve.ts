import { dirname, extname } from '../../vfs/paths';

/**
 * Finds the project file an import means.
 *
 * Follows what TypeScript and bundlers agree on: extensions may be left out,
 * "./x.js" may mean "./x.ts", and a folder stands for its index file.
 */
export type Resolution =
  | { kind: 'file'; path: string }
  | { kind: 'url'; url: string }
  | { kind: 'error'; message: string };

export interface FileLookup {
  has(path: string): boolean;
  keys(): Iterable<string>;
}

const EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.json'];
const TYPESCRIPT_TWINS: Record<string, string[]> = {
  '.js': ['.ts', '.tsx', '.jsx'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts'],
  '.cjs': ['.cts'],
};

export function resolveImport(
  specifier: string,
  importer: string,
  files: FileLookup,
  network: boolean,
): Resolution {
  if (/^https?:\/\//i.test(specifier)) {
    return network && specifier.startsWith('https:')
      ? { kind: 'url', url: specifier }
      : { kind: 'error', message: webImportMessage(specifier, network) };
  }
  if (/^(\.{0,2}\/|\.{1,2}$)/.test(specifier)) {
    const target = specifier.replace(/[?#].*$/, '');
    const path = normalize(target.startsWith('/') ? target : `${dirname(importer)}/${target}`);
    const found = findFile(path, files);
    return found ? { kind: 'file', path: found } : { kind: 'error', message: missingMessage(specifier, path, files) };
  }
  return { kind: 'error', message: packageMessage(specifier, network) };
}

export function findFile(path: string, files: FileLookup): string | null {
  if (files.has(path)) return path;
  for (const extension of EXTENSIONS) if (files.has(path + extension)) return path + extension;
  const extension = extname(path);
  for (const twin of TYPESCRIPT_TWINS[extension] ?? []) {
    const candidate = path.slice(0, -extension.length) + twin;
    if (files.has(candidate)) return candidate;
  }
  const folder = path === '/' ? '' : path;
  for (const extension of EXTENSIONS) {
    if (files.has(`${folder}/index${extension}`)) return `${folder}/index${extension}`;
  }
  return null;
}

/** Like `resolvePath`, but can't throw: odd names simply won't be found. */
export function normalize(path: string): string {
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return `/${parts.join('/')}`;
}

function missingMessage(specifier: string, path: string, files: FileLookup): string {
  const wanted = path.toLowerCase();
  for (const file of files.keys()) {
    const lower = file.toLowerCase();
    if (file !== path && (lower === wanted || lower.replace(/\.[^./]+$/, '') === wanted)) {
      return `“${specifier}” was not found, but there is ${file}. Upper and lower case matter in imports.`;
    }
  }
  return `“${specifier}” was not found. There is no ${path} in this project.`;
}

function webImportMessage(url: string, network: boolean): string {
  if (network) return `“${url}” can’t be imported because it doesn’t use https.`;
  return `“${url}” can’t be loaded: network access is off for this project. You can turn it on in the project’s settings.`;
}

/** Built-in modules of Node.js, and what to use instead where there is an answer. */
const NODE_MODULES: Record<string, string> = {
  assert: 'Use console.assert() instead.',
  buffer: 'Use Uint8Array and TextEncoder instead.',
  crypto: 'Use the global crypto object instead.',
  events: 'Use EventTarget instead.',
  fs: 'Use fetch(\'./file.txt\') to read a file of the project.',
  perf_hooks: 'Use the global performance object instead.',
  readline: 'Use prompt() with input given in advance.',
  timers: 'Use the global setTimeout() instead.',
  url: 'Use the global URL class instead.',
  util: 'console.log() already shows values in detail.',
};
const OTHER_NODE_MODULES = new Set(
  ('async_hooks child_process cluster console constants dgram diagnostics_channel dns domain http http2 https ' +
    'inspector module net os path process punycode querystring repl sea sqlite stream string_decoder sys test ' +
    'tls trace_events tty v8 vm wasi worker_threads zlib').split(' '),
);

function packageMessage(specifier: string, network: boolean): string {
  const name = specifier.replace(/^node:/, '').split('/')[0]!;
  if (specifier.startsWith('node:') || name in NODE_MODULES || OTHER_NODE_MODULES.has(name)) {
    const advice = NODE_MODULES[name];
    return `“${specifier}” is part of Node.js, which can’t run in a browser.${advice ? ` ${advice}` : ''}`;
  }
  const advice = network
    ? ` You can import it from a web address instead, such as https://esm.sh/${specifier}.`
    : '';
  return `“${specifier}” is an npm package. DuckCode has no Node.js to install packages with, so imports have to start with ./ or ../ and point to a file of this project.${advice}`;
}
