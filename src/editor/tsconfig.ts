/** Reads the parts of a project's tsconfig.json that change what the editor reports. */

type Options = Record<string, string | number | boolean | string[] | Record<string, string[]>>;

/** Numbers from TypeScript's own enums. The worker takes them as they are. */
const TARGETS: Record<string, number> = {
  es5: 1, es6: 2, es2015: 2, es2016: 3, es2017: 4, es2018: 5, es2019: 6, es2020: 7, es2021: 8,
  es2022: 9, es2023: 10, es2024: 11, esnext: 99,
};
const JSX: Record<string, number> = {
  preserve: 1, react: 2, 'react-native': 3, 'react-jsx': 4, 'react-jsxdev': 5,
};
const FLAGS = [
  'strict', 'noImplicitAny', 'strictNullChecks', 'strictFunctionTypes', 'strictBindCallApply',
  'strictPropertyInitialization', 'noImplicitThis', 'useUnknownInCatchVariables', 'alwaysStrict',
  'noUnusedLocals', 'noUnusedParameters', 'exactOptionalPropertyTypes', 'noImplicitReturns',
  'noFallthroughCasesInSwitch', 'noUncheckedIndexedAccess', 'noImplicitOverride',
  'noPropertyAccessFromIndexSignature', 'allowUnusedLabels', 'allowUnreachableCode', 'checkJs',
  'experimentalDecorators', 'emitDecoratorMetadata', 'useDefineForClassFields',
  'allowSyntheticDefaultImports', 'verbatimModuleSyntax', 'erasableSyntaxOnly', 'isolatedModules',
];

/** What applies without a tsconfig.json. Matches how DuckCode runs the code. */
export const DEFAULT_OPTIONS: Options = {
  target: TARGETS.esnext!,
  module: 99,
  moduleResolution: 100,
  moduleDetection: 3,
  jsx: JSX['react-jsx']!,
  strict: true,
  allowJs: true,
  checkJs: false,
  noEmit: true,
  allowImportingTsExtensions: true,
  resolveJsonModule: true,
  esModuleInterop: true,
  allowSyntheticDefaultImports: true,
  isolatedModules: true,
  skipLibCheck: true,
  allowNonTsExtensions: true,
};

/** JSON with comments and trailing commas. Null when it can't be read. */
export function parseJsonc(text: string): unknown {
  const withoutComments = text.replace(
    /("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    (_, string: string | undefined) => string ?? ' ',
  );
  const strict = withoutComments.replace(
    /("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g,
    (_, string: string | undefined) => string ?? '',
  );
  try {
    return JSON.parse(strict.replace(/^\ufeff/, ''));
  } catch {
    return null;
  }
}

export function compilerOptions(tsconfig: string | null): Options {
  const options: Options = { ...DEFAULT_OPTIONS };
  const parsed = tsconfig === null ? null : parseJsonc(tsconfig);
  const given = (parsed as { compilerOptions?: Record<string, unknown> } | null)?.compilerOptions;
  if (typeof given !== 'object' || given === null) return options;

  for (const flag of FLAGS) {
    if (typeof given[flag] === 'boolean') options[flag] = given[flag];
  }
  const target = TARGETS[String(given.target).toLowerCase()];
  if (target !== undefined) options.target = target;
  const jsx = JSX[String(given.jsx).toLowerCase()];
  if (jsx !== undefined) options.jsx = jsx;
  if (Array.isArray(given.lib)) {
    options.lib = given.lib
      .filter((name): name is string => typeof name === 'string')
      .map((name) => `lib.${name.toLowerCase()}.d.ts`);
  }
  if (typeof given.jsxImportSource === 'string') options.jsxImportSource = given.jsxImportSource;
  if (typeof given.paths === 'object' && given.paths !== null) {
    options.paths = given.paths as Record<string, string[]>;
    options.baseUrl = `file:///${typeof given.baseUrl === 'string' ? given.baseUrl.replace(/^\.?\//, '') : ''}`;
  }
  return options;
}
