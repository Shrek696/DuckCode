/**
 * What programs find in DuckCode besides the web's own APIs, as the text of a
 * declaration file for the editor's TypeScript service.
 */
const TEXT_MODULES = ['txt', 'md', 'csv', 'sql', 'html', 'svg'];

export const PROGRAM_GLOBALS = `
/** The path of the running file, followed by the arguments it was started with. */
declare const scriptArgs: string[];

/** Loads a CommonJS module or a JSON file of this project. */
declare function require(path: string): any;

interface ImportMeta {
  /** True in the file that was started, false in the files it imports. */
  readonly main: boolean;
}

${TEXT_MODULES.map((extension) => `declare module '*.${extension}' {\n  const text: string;\n  export default text;\n}`).join('\n')}
`;
