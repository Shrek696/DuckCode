import { build, initialize, transform, type Loader, type Message, type Plugin } from 'esbuild-wasm/esm/browser.js';
import type { Diagnostic } from '../../shared/types';
import { extname } from '../../vfs/paths';
import type {
  BundlerCall,
  BundlerMessage,
  BundlerReply,
  BundleRequest,
  BundleResult,
  TransformRequest,
  TransformResult,
} from './protocol';
import { resolveImport } from './resolve';

/**
 * esbuild in a worker. It turns projects into something browsers understand and
 * never executes any of it, which is why it may run on the trusted side.
 */
const NAMESPACE = 'project';

const LOADERS: Record<string, Loader> = {
  '.ts': 'ts', '.mts': 'ts', '.cts': 'ts', '.tsx': 'tsx',
  // Every valid script is also valid JSX, and React projects use it in .js files.
  '.js': 'jsx', '.mjs': 'jsx', '.cjs': 'jsx', '.jsx': 'jsx',
  '.json': 'json',
  '.txt': 'text', '.md': 'text', '.csv': 'text', '.sql': 'text', '.html': 'text', '.svg': 'text',
};

self.onmessage = async ({ data: { id, call } }: MessageEvent<BundlerMessage>) => {
  let reply: BundlerReply;
  try {
    reply = { id, ok: true, value: await handle(call) };
  } catch (error) {
    reply = { id, ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  self.postMessage(reply);
};

async function handle(call: BundlerCall): Promise<unknown> {
  switch (call.type) {
    case 'start':
      return initialize({ wasmModule: await WebAssembly.compile(call.wasm), worker: false });
    case 'bundle':
      return bundle(call.request);
    case 'transform':
      return transformModule(call.request);
  }
}

async function bundle(request: BundleRequest): Promise<BundleResult> {
  const result = await build({
    entryPoints: [request.entry],
    bundle: true,
    write: false,
    outfile: 'program.js',
    format: 'esm',
    platform: 'neutral',
    target: 'esnext',
    sourcemap: 'external',
    sourcesContent: false,
    // Modules may only be imported for their side effects, and names show up in
    // stack traces and printed objects.
    treeShaking: false,
    keepNames: true,
    charset: 'utf8',
    logLevel: 'silent',
    tsconfigRaw: request.files.get('/tsconfig.json') ?? '{}',
    plugins: [projectFiles(request)],
  }).catch((error: { errors?: Message[]; warnings?: Message[] }) => {
    if (!error.errors) throw error;
    return { errors: error.errors, warnings: error.warnings ?? [], outputFiles: undefined };
  });

  const code = result.outputFiles?.find((file) => file.path.endsWith('.js'));
  const sourceMap = result.outputFiles?.find((file) => file.path.endsWith('.map'));
  return {
    output: code && sourceMap ? { code: code.text, sourceMap: sourceMap.text } : null,
    diagnostics: [
      ...result.errors.map((message) => toDiagnostic(message, 'error', request.entry)),
      ...result.warnings.map((message) => toDiagnostic(message, 'warning', request.entry)),
    ],
    report: result.errors.map((message) => describe(message, request.entry)).join('\n'),
  };
}

function projectFiles(request: BundleRequest): Plugin {
  const { files, entry, network } = request;
  return {
    name: 'project-files',
    setup(pluginBuild) {
      pluginBuild.onResolve({ filter: /.*/ }, ({ path, importer, kind, namespace }) => {
        if (kind === 'entry-point') return { path, namespace: NAMESPACE };
        if (namespace !== NAMESPACE) return { path, external: true };
        const found = resolveImport(path, importer, files, network);
        if (found.kind === 'file') return { path: found.path, namespace: NAMESPACE };
        if (found.kind === 'url') return { path: found.url, external: true };
        return { errors: [{ text: found.message }] };
      });
      pluginBuild.onLoad({ filter: /.*/, namespace: NAMESPACE }, ({ path }) => {
        const loader = LOADERS[extname(path)];
        const source = files.get(path);
        if (!loader || source === undefined) return { errors: [{ text: unsupportedMessage(path) }] };
        const isScript = loader !== 'json' && loader !== 'text';
        return { contents: isScript ? withModuleMeta(source, path, path === entry) : source, loader };
      });
    },
  };
}

/**
 * Bundling puts all modules into one file, so `import.meta` can't tell them
 * apart any more. The two properties programs rely on are filled in here.
 */
function withModuleMeta(source: string, path: string, isEntry: boolean): string {
  if (!source.includes('import.meta')) return source;
  return source
    .replace(/\bimport\.meta\.url\b/g, JSON.stringify(`project://${encodeURI(path)}`))
    .replace(/\bimport\.meta\.main\b/g, String(isEntry));
}

function unsupportedMessage(path: string): string {
  const extension = extname(path);
  if (extension === '.css') {
    return `${path} is a stylesheet, and those only work on pages. Open the project’s HTML file in the preview instead.`;
  }
  return `${path} can’t be imported. Use fetch() to read ${extension ? `${extension} files` : 'files like this'}.`;
}

async function transformModule({ path, source, tsconfig }: TransformRequest): Promise<TransformResult> {
  try {
    const result = await transform(source, {
      loader: LOADERS[extname(path)] ?? 'js',
      sourcefile: path,
      sourcemap: 'external',
      sourcesContent: false,
      target: 'esnext',
      keepNames: false,
      charset: 'utf8',
      tsconfigRaw: tsconfig ?? '{}',
    });
    return {
      output: { code: result.code, sourceMap: result.map },
      diagnostics: result.warnings.map((message) => toDiagnostic(message, 'warning', path)),
    };
  } catch (error) {
    const { errors } = error as { errors?: Message[] };
    if (!errors) throw error;
    return { output: null, diagnostics: errors.map((message) => toDiagnostic(message, 'error', path)) };
  }
}

/** esbuild counts columns in UTF-8 bytes. Editors count UTF-16 units. */
function columnFromBytes(lineText: string, bytes: number): number {
  return new TextDecoder().decode(new TextEncoder().encode(lineText).subarray(0, bytes)).length;
}

function toDiagnostic(message: Message, severity: Diagnostic['severity'], fallbackPath: string): Diagnostic {
  const { location } = message;
  const base = { severity, message: message.text, source: 'JavaScript' };
  if (!location) return { ...base, path: fallbackPath, line: 1, column: 1 };
  const start = columnFromBytes(location.lineText, location.column);
  const end = columnFromBytes(location.lineText, location.column + location.length);
  return {
    ...base,
    path: pathOf(location.file),
    line: location.line,
    column: start + 1,
    endLine: location.line,
    endColumn: Math.max(end, start + 1) + 1,
  };
}

function describe(message: Message, fallbackPath: string): string {
  const { location } = message;
  if (!location) return `${fallbackPath}: error: ${message.text}`;
  const { path, line, column, endColumn } = toDiagnostic(message, 'error', fallbackPath);
  const gutter = String(line);
  const text = location.lineText.slice(0, 200);
  // Tabs keep their width in the marker line, so the marker stays in place.
  const lead = text.slice(0, column - 1).replace(/[^\t]/g, ' ');
  const marker = '~'.repeat(Math.max(1, Math.min(endColumn! - column, text.length - column + 1)));
  return [
    `${path}:${line}:${column}: error: ${message.text}`,
    `  ${gutter} | ${text}`,
    `  ${' '.repeat(gutter.length)} | ${lead}${marker}`,
  ].join('\n');
}

function pathOf(file: string): string {
  return file.replace(/^[a-z]+:(?=\/)/, '');
}
