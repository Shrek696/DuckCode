import type { Options, Plugin } from 'prettier';
import { serve } from './worker-client';

export interface FormatRequest {
  language: string;
  path: string;
  source: string;
  tabSize: number;
  insertSpaces: boolean;
  /** Content of the project's .prettierrc or .prettierrc.json. */
  config: string | null;
}

type PluginModule = { default: Plugin } | Plugin;

const estree = () => import('prettier/plugins/estree');
const babel = () => import('prettier/plugins/babel');
const typescript = () => import('prettier/plugins/typescript');
const postcss = () => import('prettier/plugins/postcss');
const html = () => import('prettier/plugins/html');
const markdown = () => import('prettier/plugins/markdown');
const yaml = () => import('prettier/plugins/yaml');
const graphql = () => import('prettier/plugins/graphql');

/** The parser for a language and the plugins it takes, embedded code included. */
const PRETTIER: Record<string, { parser: string; plugins: (() => Promise<unknown>)[] }> = {
  javascript: { parser: 'babel', plugins: [babel, estree] },
  typescript: { parser: 'typescript', plugins: [typescript, estree] },
  typescriptreact: { parser: 'typescript', plugins: [typescript, estree] },
  json: { parser: 'json', plugins: [babel, estree] },
  jsonc: { parser: 'jsonc', plugins: [babel, estree] },
  css: { parser: 'css', plugins: [postcss] },
  scss: { parser: 'scss', plugins: [postcss] },
  less: { parser: 'less', plugins: [postcss] },
  html: { parser: 'html', plugins: [html, postcss, babel, estree] },
  markdown: { parser: 'markdown', plugins: [markdown, babel, estree, postcss, html, yaml] },
  yaml: { parser: 'yaml', plugins: [yaml] },
  graphql: { parser: 'graphql', plugins: [graphql] },
};

/** Settings of a .prettierrc that only change the style. Plugins are ignored. */
const STYLE_OPTIONS = [
  'printWidth', 'tabWidth', 'useTabs', 'semi', 'singleQuote', 'quoteProps', 'jsxSingleQuote',
  'trailingComma', 'bracketSpacing', 'objectWrap', 'bracketSameLine', 'arrowParens', 'proseWrap',
  'htmlWhitespaceSensitivity', 'endOfLine', 'singleAttributePerLine', 'experimentalTernaries',
] as const;

serve<FormatRequest>(async (request) => {
  if (request.language === 'sql') return formatSql(request);
  const setup = PRETTIER[request.language];
  if (!setup) throw new Error('There is no formatter for this language.');
  const [{ format }, ...plugins] = await Promise.all([
    import('prettier/standalone'),
    ...setup.plugins.map((load) => load() as Promise<PluginModule>),
  ]);
  const options: Options = {
    parser: setup.parser,
    plugins: plugins.map((module) => ('default' in module ? module.default : module)),
    tabWidth: request.tabSize,
    useTabs: !request.insertSpaces,
    singleQuote: request.language !== 'json' && request.language !== 'css',
    printWidth: 100,
    ...styleFrom(request.config),
  };
  return format(request.source, options);
});

function styleFrom(config: string | null): Options {
  if (!config) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(config);
  } catch {
    // .prettierrc may also be YAML. Plain "key: value" lines cover most of them.
    parsed = Object.fromEntries(
      [...config.matchAll(/^\s*(\w+)\s*:\s*(.+?)\s*$/gm)].map(([, key, value]) => [key, readScalar(value!)]),
    );
  }
  if (typeof parsed !== 'object' || parsed === null) return {};
  const source = parsed as Record<string, unknown>;
  return Object.fromEntries(STYLE_OPTIONS.filter((name) => name in source).map((name) => [name, source[name]]));
}

function readScalar(value: string): unknown {
  if (value === 'true' || value === 'false') return value === 'true';
  return /^\d+$/.test(value) ? Number(value) : value.replace(/^(['"])(.*)\1$/, '$2');
}

async function formatSql({ source, tabSize, insertSpaces }: FormatRequest): Promise<string> {
  const { formatDialect, sqlite } = await import('sql-formatter');
  const formatted = formatDialect(source, {
    dialect: sqlite,
    tabWidth: tabSize,
    useTabs: !insertSpaces,
    keywordCase: 'upper',
    dataTypeCase: 'upper',
    functionCase: 'lower',
    linesBetweenQueries: 1,
  });
  return `${formatted.trimEnd()}\n`;
}
