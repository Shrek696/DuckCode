import { basename, extname } from '../vfs/paths';

/**
 * What the editor knows about a language. Whether its files can be *executed*
 * is a different question that only the runtime manager answers.
 *
 * - "full": completions, hover, go to definition and diagnostics from a real
 *   language service.
 * - "checked": a real linter and formatter, completions from the words around.
 * - "basic": highlighting, folding, brackets and completions from words.
 */
export type EditorSupport = 'full' | 'checked' | 'basic';

export interface Language {
  id: string;
  name: string;
  extensions: string[];
  filenames?: string[];
  support: EditorSupport;
  /** TextMate scope of the grammar. Plain text has none. */
  scope?: string;
  /** Loads the grammar with everything it embeds. */
  grammar?: () => Promise<{ default: unknown[] }>;
  /** Brackets, comments and indentation rules. */
  behaviour?: () => Promise<{ conf: unknown }>;
  formatter?: 'prettier' | 'sql' | 'ruff';
  /** The language needs tabs, or a fixed indent, whatever the settings say. */
  indent?: { tabs?: boolean; size?: number };
}

export const LANGUAGES: Language[] = [
  {
    id: 'html',
    name: 'HTML',
    extensions: ['.html', '.htm', '.xhtml'],
    support: 'full',
    scope: 'text.html.basic',
    grammar: () => import('@shikijs/langs/html'),
    behaviour: () => import('monaco-editor/languages/definitions/html/html.js'),
    formatter: 'prettier',
  },
  {
    id: 'css',
    name: 'CSS',
    extensions: ['.css'],
    support: 'full',
    scope: 'source.css',
    grammar: () => import('@shikijs/langs/css'),
    behaviour: () => import('monaco-editor/languages/definitions/css/css.js'),
    formatter: 'prettier',
  },
  {
    id: 'scss',
    name: 'SCSS',
    extensions: ['.scss'],
    support: 'full',
    scope: 'source.css.scss',
    grammar: () => import('@shikijs/langs/scss'),
    behaviour: () => import('monaco-editor/languages/definitions/scss/scss.js'),
    formatter: 'prettier',
  },
  {
    id: 'less',
    name: 'Less',
    extensions: ['.less'],
    support: 'full',
    scope: 'source.css.less',
    grammar: () => import('@shikijs/langs/less'),
    behaviour: () => import('monaco-editor/languages/definitions/less/less.js'),
    formatter: 'prettier',
  },
  {
    id: 'javascript',
    name: 'JavaScript',
    extensions: ['.js', '.mjs', '.cjs', '.jsx'],
    support: 'full',
    scope: 'source.js',
    grammar: () => import('@shikijs/langs/javascript'),
    behaviour: () => import('monaco-editor/languages/definitions/typescript/typescript.js'),
    formatter: 'prettier',
  },
  {
    id: 'typescript',
    name: 'TypeScript',
    extensions: ['.ts', '.mts', '.cts'],
    support: 'full',
    scope: 'source.ts',
    grammar: () => import('@shikijs/langs/typescript'),
    behaviour: () => import('monaco-editor/languages/definitions/typescript/typescript.js'),
    formatter: 'prettier',
  },
  {
    id: 'typescriptreact',
    name: 'TypeScript JSX',
    extensions: ['.tsx'],
    support: 'full',
    scope: 'source.tsx',
    grammar: () => import('@shikijs/langs/tsx'),
    behaviour: () => import('monaco-editor/languages/definitions/typescript/typescript.js'),
    formatter: 'prettier',
  },
  {
    id: 'json',
    name: 'JSON',
    extensions: ['.json', '.webmanifest', '.geojson', '.map'],
    support: 'full',
    scope: 'source.json',
    grammar: () => import('@shikijs/langs/json'),
    behaviour: () => import('./behaviour').then((module) => module.json),
    formatter: 'prettier',
  },
  {
    id: 'jsonc',
    name: 'JSON with comments',
    extensions: ['.jsonc', '.code-workspace'],
    filenames: ['tsconfig.json', 'jsconfig.json'],
    support: 'basic',
    scope: 'source.json.comments',
    grammar: () => import('@shikijs/langs/jsonc'),
    behaviour: () => import('./behaviour').then((module) => module.json),
    formatter: 'prettier',
  },
  {
    id: 'python',
    name: 'Python',
    extensions: ['.py', '.pyi', '.pyw'],
    support: 'checked',
    scope: 'source.python',
    grammar: () => import('@shikijs/langs/python'),
    behaviour: () => import('monaco-editor/languages/definitions/python/python.js'),
    formatter: 'ruff',
    indent: { size: 4 },
  },
  {
    id: 'sql',
    name: 'SQL',
    extensions: ['.sql'],
    support: 'basic',
    scope: 'source.sql',
    grammar: () => import('@shikijs/langs/sql'),
    behaviour: () => import('monaco-editor/languages/definitions/sql/sql.js'),
    formatter: 'sql',
  },
  {
    id: 'php',
    name: 'PHP',
    extensions: ['.php', '.phtml'],
    support: 'basic',
    scope: 'source.php',
    grammar: () => import('@shikijs/langs/php'),
    behaviour: () => import('monaco-editor/languages/definitions/php/php.js'),
    indent: { size: 4 },
  },
  {
    id: 'c',
    name: 'C',
    extensions: ['.c', '.h'],
    support: 'basic',
    scope: 'source.c',
    grammar: () => import('@shikijs/langs/c'),
    behaviour: () => import('monaco-editor/languages/definitions/cpp/cpp.js'),
    indent: { size: 4 },
  },
  {
    id: 'cpp',
    name: 'C++',
    extensions: ['.cpp', '.cc', '.cxx', '.hpp', '.hh', '.hxx', '.ino'],
    support: 'basic',
    scope: 'source.cpp',
    grammar: () => import('@shikijs/langs/cpp'),
    behaviour: () => import('monaco-editor/languages/definitions/cpp/cpp.js'),
    indent: { size: 4 },
  },
  {
    id: 'csharp',
    name: 'C#',
    extensions: ['.cs', '.csx'],
    support: 'basic',
    scope: 'source.cs',
    grammar: () => import('@shikijs/langs/csharp'),
    behaviour: () => import('monaco-editor/languages/definitions/csharp/csharp.js'),
    indent: { size: 4 },
  },
  {
    id: 'java',
    name: 'Java',
    extensions: ['.java'],
    support: 'basic',
    scope: 'source.java',
    grammar: () => import('@shikijs/langs/java'),
    behaviour: () => import('monaco-editor/languages/definitions/java/java.js'),
    indent: { size: 4 },
  },
  {
    id: 'rust',
    name: 'Rust',
    extensions: ['.rs'],
    support: 'basic',
    scope: 'source.rust',
    grammar: () => import('@shikijs/langs/rust'),
    behaviour: () => import('monaco-editor/languages/definitions/rust/rust.js'),
    indent: { size: 4 },
  },
  {
    id: 'go',
    name: 'Go',
    extensions: ['.go'],
    support: 'basic',
    scope: 'source.go',
    grammar: () => import('@shikijs/langs/go'),
    behaviour: () => import('monaco-editor/languages/definitions/go/go.js'),
    indent: { tabs: true, size: 4 },
  },
  {
    id: 'kotlin',
    name: 'Kotlin',
    extensions: ['.kt', '.kts'],
    support: 'basic',
    scope: 'source.kotlin',
    grammar: () => import('@shikijs/langs/kotlin'),
    behaviour: () => import('monaco-editor/languages/definitions/kotlin/kotlin.js'),
    indent: { size: 4 },
  },
  {
    id: 'swift',
    name: 'Swift',
    extensions: ['.swift'],
    support: 'basic',
    scope: 'source.swift',
    grammar: () => import('@shikijs/langs/swift'),
    behaviour: () => import('monaco-editor/languages/definitions/swift/swift.js'),
    indent: { size: 4 },
  },
  {
    id: 'ruby',
    name: 'Ruby',
    extensions: ['.rb', '.rake', '.gemspec'],
    filenames: ['gemfile', 'rakefile'],
    support: 'basic',
    scope: 'source.ruby',
    grammar: () => import('@shikijs/langs/ruby'),
    behaviour: () => import('monaco-editor/languages/definitions/ruby/ruby.js'),
  },
  {
    id: 'lua',
    name: 'Lua',
    extensions: ['.lua'],
    support: 'basic',
    scope: 'source.lua',
    grammar: () => import('@shikijs/langs/lua'),
    behaviour: () => import('monaco-editor/languages/definitions/lua/lua.js'),
  },
  {
    id: 'dart',
    name: 'Dart',
    extensions: ['.dart'],
    support: 'basic',
    scope: 'source.dart',
    grammar: () => import('@shikijs/langs/dart'),
    behaviour: () => import('monaco-editor/languages/definitions/dart/dart.js'),
  },
  {
    id: 'r',
    name: 'R',
    extensions: ['.r'],
    support: 'basic',
    scope: 'source.r',
    grammar: () => import('@shikijs/langs/r'),
    behaviour: () => import('monaco-editor/languages/definitions/r/r.js'),
  },
  {
    id: 'markdown',
    name: 'Markdown',
    extensions: ['.md', '.markdown'],
    support: 'basic',
    scope: 'text.html.markdown',
    grammar: () => import('./markdown-grammar'),
    behaviour: () => import('monaco-editor/languages/definitions/markdown/markdown.js'),
    formatter: 'prettier',
  },
  {
    id: 'xml',
    name: 'XML',
    extensions: ['.xml', '.svg', '.xsd', '.xsl', '.xslt', '.plist', '.csproj'],
    support: 'basic',
    scope: 'text.xml',
    grammar: () => import('@shikijs/langs/xml'),
    behaviour: () => import('monaco-editor/languages/definitions/xml/xml.js'),
  },
  {
    id: 'yaml',
    name: 'YAML',
    extensions: ['.yaml', '.yml'],
    support: 'basic',
    scope: 'source.yaml',
    grammar: () => import('@shikijs/langs/yaml'),
    behaviour: () => import('monaco-editor/languages/definitions/yaml/yaml.js'),
    formatter: 'prettier',
    indent: { size: 2 },
  },
  {
    id: 'toml',
    name: 'TOML',
    extensions: ['.toml'],
    filenames: ['cargo.lock', 'poetry.lock'],
    support: 'basic',
    scope: 'source.toml',
    grammar: () => import('@shikijs/langs/toml'),
    behaviour: () => import('./behaviour').then((module) => module.hash),
  },
  {
    id: 'ini',
    name: 'INI',
    extensions: ['.ini', '.cfg', '.conf', '.properties'],
    filenames: ['.editorconfig', '.gitconfig', '.npmrc'],
    support: 'basic',
    scope: 'source.ini',
    grammar: () => import('@shikijs/langs/ini'),
    behaviour: () => import('monaco-editor/languages/definitions/ini/ini.js'),
  },
  {
    id: 'shell',
    name: 'Bash',
    extensions: ['.sh', '.bash', '.zsh'],
    filenames: ['.bashrc', '.zshrc', '.profile', '.gitignore', '.dockerignore'],
    support: 'basic',
    scope: 'source.shell',
    grammar: () => import('@shikijs/langs/shellscript'),
    behaviour: () => import('monaco-editor/languages/definitions/shell/shell.js'),
  },
  {
    id: 'powershell',
    name: 'PowerShell',
    extensions: ['.ps1', '.psm1', '.psd1'],
    support: 'basic',
    scope: 'source.powershell',
    grammar: () => import('@shikijs/langs/powershell'),
    behaviour: () => import('monaco-editor/languages/definitions/powershell/powershell.js'),
  },
  {
    id: 'bat',
    name: 'Batch',
    extensions: ['.bat', '.cmd'],
    support: 'basic',
    scope: 'source.batchfile',
    grammar: () => import('@shikijs/langs/bat'),
    behaviour: () => import('monaco-editor/languages/definitions/bat/bat.js'),
  },
  {
    id: 'dockerfile',
    name: 'Dockerfile',
    extensions: ['.dockerfile'],
    filenames: ['dockerfile', 'containerfile'],
    support: 'basic',
    scope: 'source.dockerfile',
    grammar: () => import('@shikijs/langs/docker'),
    behaviour: () => import('monaco-editor/languages/definitions/dockerfile/dockerfile.js'),
  },
  {
    id: 'makefile',
    name: 'Makefile',
    extensions: ['.mk'],
    filenames: ['makefile', 'gnumakefile'],
    support: 'basic',
    scope: 'source.makefile',
    grammar: () => import('@shikijs/langs/make'),
    behaviour: () => import('./behaviour').then((module) => module.hash),
    indent: { tabs: true, size: 4 },
  },
  {
    id: 'graphql',
    name: 'GraphQL',
    extensions: ['.graphql', '.gql'],
    support: 'basic',
    scope: 'source.graphql',
    grammar: () => import('@shikijs/langs/graphql'),
    behaviour: () => import('monaco-editor/languages/definitions/graphql/graphql.js'),
    formatter: 'prettier',
  },
  {
    id: 'vue',
    name: 'Vue',
    extensions: ['.vue'],
    support: 'basic',
    scope: 'text.html.vue',
    grammar: () => import('@shikijs/langs/vue'),
    behaviour: () => import('monaco-editor/languages/definitions/html/html.js'),
  },
  {
    id: 'svelte',
    name: 'Svelte',
    extensions: ['.svelte'],
    support: 'basic',
    scope: 'source.svelte',
    grammar: () => import('@shikijs/langs/svelte'),
    behaviour: () => import('monaco-editor/languages/definitions/html/html.js'),
  },
  {
    id: 'diff',
    name: 'Diff',
    extensions: ['.diff', '.patch'],
    support: 'basic',
    scope: 'source.diff',
    grammar: () => import('@shikijs/langs/diff'),
  },
  {
    id: 'plaintext',
    name: 'Plain text',
    extensions: ['.txt', '.log', '.csv', '.tsv', '.text'],
    support: 'basic',
  },
];

const byId = new Map(LANGUAGES.map((language) => [language.id, language]));
const byExtension = new Map(
  LANGUAGES.flatMap((language) => language.extensions.map((extension) => [extension, language] as const)),
);
const byFilename = new Map(
  LANGUAGES.flatMap((language) => (language.filenames ?? []).map((name) => [name, language] as const)),
);

export const PLAIN_TEXT = byId.get('plaintext')!;

export function languageById(id: string): Language {
  return byId.get(id) ?? PLAIN_TEXT;
}

/** The language of a file. The first line decides for scripts without extension. */
export function languageForPath(path: string, firstLine?: string): Language {
  const name = basename(path).toLowerCase();
  const known = byFilename.get(name) ?? byExtension.get(extname(path));
  if (known) return known;
  if (name.startsWith('dockerfile')) return byId.get('dockerfile')!;
  if (name.startsWith('.env')) return byId.get('shell')!;
  if (firstLine?.startsWith('#!')) {
    if (/\bpython/.test(firstLine)) return byId.get('python')!;
    if (/\b(node|deno|bun)\b/.test(firstLine)) return byId.get('javascript')!;
    if (/\b(ba|z|da|k)?sh\b/.test(firstLine)) return byId.get('shell')!;
    if (/\bphp\b/.test(firstLine)) return byId.get('php')!;
    if (/\bruby\b/.test(firstLine)) return byId.get('ruby')!;
  }
  return PLAIN_TEXT;
}
