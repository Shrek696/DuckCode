import { mimeType } from '../runtime/mime';
import { getBundler } from '../runtime/bundler';
import { AssetStore } from '../runtime/assets';
import { normalize, resolveImport, findFile } from '../runtime/bundler/resolve';
import type { InlineScript, PageBoot, PageState } from '../sandbox/preview/protocol';
import type { FileContent, FileSnapshot, SourceLocation } from '../shared/types';
import { extname } from '../vfs/paths';
import { applyEdits, LineMap, positionAt, type Edit, type Position } from './edits';
import { attributeOf, scanTags, scriptKind } from './html';
import { EMPTY_IMPORT_MAP, isInSite, parseImportMap, resolveSpecifier, type ImportMap } from './importmap';
import { Positions } from './positions';
import { analyzeScript, type ImportUse, type ScriptAnalysis, type ScriptOptions } from './script';
import { parseUrl, pathOf, RUNTIME, urlOf } from './site';

/**
 * Turns a page and the files it uses into something the sandbox can show.
 *
 * This runs in the app and only ever reads the project's code. Work on scripts
 * is remembered by content, so a reload only prepares what has changed.
 */
export interface BuildOptions {
  network: boolean;
  loopGuard: boolean;
}

export interface BuildProblem {
  message: string;
  location?: SourceLocation;
}

export interface BuiltPage {
  boot: PageBoot;
  positions: Positions;
  problems: BuildProblem[];
}

const TRANSLATED = new Set(['.ts', '.tsx', '.jsx', '.mts', '.cts']);
const SCRIPTS = new Set(['.js', '.mjs', '.cjs', ...TRANSLATED]);
/** Larger scripts are libraries. They run as they are, apart from their imports. */
const MAX_ANALYZED_CHARS = 1_500_000;
/** How many files an `import()` with an unknown target may bring in. */
const MAX_OPEN_IMPORTS = 300;

interface Source {
  /** JavaScript, before edits. */
  code: string;
  sourceMap: string | null;
}

type Translation = Source | { problem: BuildProblem };

interface Remembered<T> {
  key: unknown[];
  value: T;
}

/** Files of one project. Lives as long as the preview session. */
export class SiteBuilder {
  readonly #store = new AssetStore();
  readonly #blobs = new Map<string, { content: FileContent; blob: Blob }>();
  readonly #translations = new Map<string, Remembered<Promise<Translation>>>();
  readonly #analyses = new Map<string, Remembered<ScriptAnalysis | null>>();

  async build(snapshot: FileSnapshot, url: string, options: BuildOptions, state: PageState): Promise<BuiltPage> {
    const files = new Map(snapshot.files.map(({ path, content }) => [path, content]));
    const page = pathOf(url) ?? '/';
    const html = textOf(files.get(page)) ?? '';
    const site = new PageBuild(this, files, page, html, options);
    await site.run();
    return {
      boot: {
        url,
        html,
        files: this.#blobsOf(files),
        styles: stylesOf(files),
        scripts: site.scripts,
        modules: site.modules,
        inline: site.inline,
        handlers: site.handlers,
        importMap: site.importMap,
        options,
        state,
      },
      positions: site.positions,
      problems: site.problems,
    };
  }

  #blobsOf(files: Map<string, FileContent>): Map<string, Blob> {
    const blobs = new Map<string, Blob>();
    for (const [path, content] of files) {
      let known = this.#blobs.get(path);
      if (known?.content !== content) {
        known = { content, blob: new Blob([content as BlobPart], { type: mimeType(path) }) };
        this.#blobs.set(path, known);
      }
      blobs.set(path, known.blob);
    }
    for (const path of this.#blobs.keys()) if (!files.has(path)) this.#blobs.delete(path);
    return blobs;
  }

  /** TypeScript and JSX become JavaScript. Everything else is JavaScript already. */
  translate(path: string, code: string, tsconfig: string | undefined): Promise<Translation> {
    if (!TRANSLATED.has(extname(path))) return Promise.resolve({ code, sourceMap: null });
    const key = [code, tsconfig];
    const known = this.#translations.get(path);
    if (known && isSame(known.key, key)) return known.value;
    const value = this.#transform(path, code, tsconfig);
    this.#translations.set(path, { key, value });
    // Starting the bundler can fail for reasons that pass, such as a lost connection.
    value.catch(() => this.#translations.delete(path));
    return value;
  }

  async #transform(path: string, source: string, tsconfig: string | undefined): Promise<Translation> {
    const bundler = await getBundler(this.#store);
    const { output, diagnostics } = await bundler.transform({ path, source, ...(tsconfig !== undefined && { tsconfig }) });
    if (output) return { code: output.code, sourceMap: output.sourceMap };
    const [first] = diagnostics;
    return {
      problem: first
        ? { message: first.message, location: { path, line: first.line, column: first.column } }
        : { message: `${path} could not be translated.`, location: { path, line: 1 } },
    };
  }

  analyze(id: string, code: string, options: ScriptOptions): ScriptAnalysis | null {
    const key = [code, options.kind, options.loopGuard, options.url, options.describeLine(1)];
    const known = this.#analyses.get(id);
    if (known && isSame(known.key, key)) return known.value;
    const value = code.length > MAX_ANALYZED_CHARS ? null : analyzeScript(code, options);
    this.#analyses.set(id, { key, value });
    return value;
  }
}

interface Module {
  /** The code with everything but the static imports in place. */
  source: Source;
  edits: Edit[];
  imports: ImportUse[];
  /** Addresses of the modules it imports, by position in `imports`. Null when one can't be had. */
  targets: (string | null)[];
  path: string;
  origin: Position;
  problem: BuildProblem | null;
}

class PageBuild {
  readonly scripts = new Map<string, string>();
  readonly modules = new Map<string, string>();
  readonly inline = new Map<number, InlineScript>();
  handlers: PageBoot['handlers'] = null;
  importMap: ImportMap = EMPTY_IMPORT_MAP;
  readonly positions = new Positions();
  readonly problems: BuildProblem[] = [];

  readonly #builder: SiteBuilder;
  readonly #files: Map<string, FileContent>;
  readonly #page: string;
  readonly #html: string;
  readonly #options: BuildOptions;
  readonly #graph = new Map<string, Module>();
  readonly #classic = new Set<string>();
  readonly #tsconfig: string | undefined;
  /** What relative addresses in the page resolve against. */
  #base: string;
  /** All classic scripts of a page share its address and never share a position. */
  readonly #inlineLines = new LineMap();

  constructor(builder: SiteBuilder, files: Map<string, FileContent>, page: string, html: string, options: BuildOptions) {
    this.#builder = builder;
    this.#files = files;
    this.#page = page;
    this.#html = html;
    this.#options = options;
    this.#tsconfig = textOf(files.get('/tsconfig.json'));
    this.#base = urlOf(page);
    this.positions.add(this.#base, page, this.#inlineLines);
  }

  async run(): Promise<void> {
    const html = this.#html;
    const scripts: { kind: 'classic' | 'module'; src: string | undefined; start: number; end: number }[] = [];
    const handlers: { start: number; code: string }[] = [];
    let mapText: { start: number; end: number } | null = null;
    let hasBase = false;
    scanTags(html, (tag) => {
      if (tag.name === 'base' && !hasBase) {
        const url = parseUrl(attributeOf(tag, 'href') ?? '', this.#base);
        if (url && isInSite(url.href)) this.#base = url.href;
        hasBase = true;
      }
      if (tag.name === 'script') {
        const kind = scriptKind(attributeOf(tag, 'type'));
        const { start, end } = tag.text!;
        if (kind === 'importmap') mapText ??= { start, end };
        else if (kind !== 'data') scripts.push({ kind, src: attributeOf(tag, 'src'), start, end });
      }
      for (const { name, value, start } of tag.attributes) {
        if (/^on[a-z]+$/.test(name) && value.trim() !== '') handlers.push({ start, code: value });
      }
    });
    if (mapText) this.#readImportMap(mapText);

    const entries: string[] = [];
    const pending: Promise<unknown>[] = [];
    for (const { kind, src, start, end } of scripts) {
      if (src !== undefined) {
        const path = this.#fileAt(src, this.#base);
        if (path === null) continue;
        if (kind === 'classic') pending.push(this.#addClassic(path));
        else entries.push(urlOf(path));
        if (kind === 'module') pending.push(this.#addModule(urlOf(path)));
      } else if (kind === 'classic') {
        this.#addInlineScript(html.slice(start, end), start);
      } else {
        const url = `${urlOf(this.#page)}?inline-module=${start}`;
        entries.push(url);
        pending.push(this.#addInlineModule(url, html.slice(start, end), start));
      }
    }
    this.#addHandlers(handlers);
    await Promise.all(pending);
    this.#link(entries);
    for (const { kind, src, start } of scripts) {
      if (kind !== 'module' || src !== undefined) continue;
      const url = `${urlOf(this.#page)}?inline-module=${start}`;
      this.inline.set(start, { kind, code: this.modules.get(url) ?? '' });
      this.modules.delete(url);
    }
  }

  #readImportMap({ start, end }: { start: number; end: number }): void {
    try {
      this.importMap = parseImportMap(this.#html.slice(start, end), this.#base);
    } catch (error) {
      const message = `The import map isn’t valid JSON: ${error instanceof Error ? error.message : String(error)}`;
      this.problems.push({ message, location: { path: this.#page, ...positionAt(this.#html, start) } });
    }
  }

  /** The project file an address leads to. "app.js" also finds app.ts. */
  #fileAt(address: string, base: string): string | null {
    const path = pathOf(address, base);
    if (path === null) return null;
    const found = findFile(normalize(path), this.#files);
    return found !== null && SCRIPTS.has(extname(found)) ? found : null;
  }

  #scriptOptions(kind: ScriptOptions['kind'], path: string, url: string, firstLine = 1): ScriptOptions {
    return {
      kind,
      url,
      loopGuard: this.#options.loopGuard,
      describeLine: (line) => `${path.slice(1)}, line ${line + firstLine - 1}`,
    };
  }

  /* ------------------------------------------------------ classic scripts --- */

  async #addClassic(path: string): Promise<void> {
    if (this.#classic.has(path)) return;
    this.#classic.add(path);
    const text = textOf(this.#files.get(path));
    if (text === undefined) return;
    const source = await this.#builder.translate(path, text, this.#tsconfig);
    if ('problem' in source) {
      this.problems.push(source.problem);
      this.scripts.set(path, '');
      return;
    }
    const url = urlOf(path);
    const analysis = this.#builder.analyze(`classic:${path}`, source.code, this.#scriptOptions('classic', path, url));
    const { code, lines } = applyEdits(source.code, analysis?.edits ?? []);
    this.positions.add(url, path, lines, source.sourceMap);
    this.scripts.set(path, named(code, url));
    if (analysis) await this.#follow(analysis, url);
  }

  /** Prepares what a script may load later: imported modules, and scripts it mentions by name. */
  async #follow(analysis: ScriptAnalysis, importer: string): Promise<void> {
    const pending: Promise<unknown>[] = [];
    for (const { specifier, dynamic } of analysis.imports) {
      if (!dynamic) continue;
      const target = this.#resolve(specifier, importer);
      if (typeof target === 'string' && isInSite(target)) pending.push(this.#addModule(target));
    }
    for (const mention of analysis.mentions) {
      const path = this.#fileAt(mention, this.#base);
      if (path !== null) pending.push(this.#addClassic(path), this.#addModule(urlOf(path)));
    }
    if (analysis.hasOpenImport) {
      const scripts = [...this.#files.keys()].filter((path) => SCRIPTS.has(extname(path)));
      for (const path of scripts.slice(0, MAX_OPEN_IMPORTS)) pending.push(this.#addModule(urlOf(path)));
    }
    await Promise.all(pending);
  }

  #addInlineScript(code: string, start: number): void {
    const origin = positionAt(this.#html, start);
    const url = urlOf(this.#page);
    const options = this.#scriptOptions('classic', this.#page, url, origin.line);
    const analysis = this.#builder.analyze(`inline:${this.#page}:${start}`, code, options);
    const edited = applyEdits(code, analysis?.edits ?? [], origin, this.#inlineLines);
    this.inline.set(start, { kind: 'classic', code: named(edited.code, url) });
  }

  /**
   * Attributes like onclick become functions of one script. That way they get
   * the same treatment as other code, and WebKit reports their errors in full,
   * which it doesn't do for code inside a sandboxed page.
   */
  #addHandlers(handlers: { start: number; code: string }[]): void {
    if (handlers.length === 0) return;
    const url = `${urlOf(this.#page)}?attributes`;
    const offsets: number[] = [];
    let script = '';
    let line = 1;
    const lines = new LineMap();
    for (const { start, code } of handlers) {
      const origin = positionAt(this.#html, start);
      const options = this.#scriptOptions('handler', this.#page, url, origin.line);
      const analysis = this.#builder.analyze(`handler:${this.#page}:${start}`, code, options);
      // Leaves broken code to the browser, which reports it when it is used.
      if (!analysis) continue;
      const edited = applyEdits(code, analysis.edits);
      const lead = `${RUNTIME}.on(${start},function(event){with(document)with(this.form||{})with(this)return function(event){`;
      const body = edited.code.split('\n');
      for (let index = 0; index < body.length; index++) {
        const shift = index === 0 ? lead.length : 0;
        lines.add(line + index, 1, origin.line + index, index === 0 ? origin.column : 1);
        lines.add(line + index, shift + 1, origin.line + index, index === 0 ? origin.column : 1);
      }
      script += `${lead}${edited.code}\n}.call(this,event)});\n`;
      line += body.length + 1;
      offsets.push(start);
    }
    this.handlers = { code: named(script, url), offsets };
    this.positions.add(url, this.#page, lines);
  }

  /* -------------------------------------------------------------- modules --- */

  /** An address for a specifier, or what is wrong with it. */
  #resolve(specifier: string, importer: string): string | { message: string } {
    const address = resolveSpecifier(specifier, importer, this.importMap);
    if (/^(?:data|blob):/i.test(address)) return address;
    const path = pathOf(address);
    // The bundler's rules decide what a path means and explain what is wrong.
    const wanted = path ?? address;
    const found = resolveImport(wanted, '/', this.#files, this.#options.network);
    if (found.kind === 'url') return found.url;
    if (found.kind === 'file') return urlOf(found.path);
    if (path === null) return { message: found.message };
    const explained = resolveImport(specifier, pathOf(importer) ?? '/', this.#files, this.#options.network);
    return { message: explained.kind === 'error' ? explained.message : found.message };
  }

  async #addModule(url: string): Promise<void> {
    if (this.#graph.has(url)) return;
    const path = pathOf(url)!;
    const module: Module = {
      source: { code: '', sourceMap: null }, edits: [], imports: [], targets: [],
      path, origin: { line: 1, column: 1 }, problem: null,
    };
    this.#graph.set(url, module);
    const text = textOf(this.#files.get(path));
    const wrapped = wrapAsset(path, text);
    if (wrapped !== null) {
      if (typeof wrapped === 'string') module.source.code = wrapped;
      else module.problem = wrapped;
      return;
    }
    const source = await this.#builder.translate(path, text ?? '', this.#tsconfig);
    if ('problem' in source) module.problem = source.problem;
    else await this.#readModule(module, `module:${path}`, url, source);
  }

  async #addInlineModule(url: string, code: string, start: number): Promise<void> {
    const module: Module = {
      source: { code, sourceMap: null }, edits: [], imports: [], targets: [],
      path: this.#page, origin: positionAt(this.#html, start), problem: null,
    };
    this.#graph.set(url, module);
    await this.#readModule(module, `inline-module:${this.#page}:${start}`, url, module.source);
  }

  async #readModule(module: Module, id: string, url: string, source: Source): Promise<void> {
    module.source = source;
    // An inline module's imports are relative to the page, not to its own name.
    const importer = url.includes('?') ? this.#base : url;
    const options = this.#scriptOptions('module', module.path, importer, module.origin.line);
    const analysis = this.#builder.analyze(id, source.code, options) ?? (await scanImports(source.code));
    module.edits = analysis.edits;
    module.imports = analysis.imports.filter((use) => !use.dynamic);
    const pending: Promise<unknown>[] = [this.#follow(analysis, importer)];
    for (const use of module.imports) {
      const target = this.#resolve(use.specifier, importer);
      if (typeof target === 'string') {
        module.targets.push(target);
        if (isInSite(target)) pending.push(this.#addModule(target));
      } else {
        module.targets.push(null);
        module.problem ??= { message: target.message, location: locate(module, use.start) };
      }
    }
    await Promise.all(pending);
  }

  /** Puts the addresses into the modules. Those that can't work are replaced. */
  #link(entries: string[]): void {
    const broken = this.#findBroken();
    for (const [url, module] of this.#graph) {
      const reason = broken.get(url);
      if (reason) {
        // Like in a browser, nothing of a graph with a missing part runs.
        const shown = JSON.stringify(reason.message);
        this.modules.set(url, `throw ${RUNTIME}.brokenModule(${shown});\nexport default null;`);
        continue;
      }
      const edits = [...module.edits];
      module.imports.forEach((use, index) => {
        const target = module.targets[index]!;
        edits.push({ start: use.start, end: use.end, text: JSON.stringify(target) });
        if (isInSite(target)) edits.push(...blankAttributes(module.source.code, use));
      });
      const { code, lines } = applyEdits(module.source.code, edits, module.origin);
      this.positions.add(url, module.path, lines, module.source.sourceMap);
      this.modules.set(url, named(code, url));
    }
    // Only what the page asks for is worth an error. Modules may lie around unused.
    const reported = new Set<BuildProblem>();
    const seen = new Set<string>();
    const report = (url: string): void => {
      if (seen.has(url)) return;
      seen.add(url);
      const module = this.#graph.get(url);
      if (!module) return;
      if (module.problem) reported.add(module.problem);
      for (const target of module.targets) if (target !== null) report(target);
    };
    entries.forEach(report);
    this.problems.push(...reported);
  }

  #findBroken(): Map<string, BuildProblem> {
    const broken = new Map<string, BuildProblem>();
    for (const [url, { problem }] of this.#graph) if (problem) broken.set(url, problem);
    for (let grew = broken.size > 0; grew; ) {
      grew = false;
      for (const [url, { targets }] of this.#graph) {
        if (broken.has(url)) continue;
        const cause = targets.find((target) => target !== null && broken.has(target));
        if (!cause) continue;
        broken.set(url, broken.get(cause)!);
        grew = true;
      }
    }
    return broken;
  }
}

/** Data, styles and pictures can be imported too, the way bundlers do it. */
function wrapAsset(path: string, text: string | undefined): string | BuildProblem | null {
  const extension = extname(path);
  if (SCRIPTS.has(extension)) return null;
  if (extension === '.css') return `export default ${RUNTIME}.importStyle(${JSON.stringify(path)});`;
  if (extension !== '.json') return `export default ${JSON.stringify(urlOf(path))};`;
  try {
    JSON.parse(text ?? '');
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { message: `${path.slice(1)} isn’t valid JSON: ${reason}`, location: { path, line: 1 } };
  }
  return `export default JSON.parse(${JSON.stringify(text)});`;
}

/** Removes `with { type: 'json' }`, because project files always arrive as JavaScript. */
function blankAttributes(code: string, { end, statementEnd }: ImportUse): Edit[] {
  const rest = code.slice(end, statementEnd);
  const clause = /^[\s\S]*\}/.exec(rest);
  if (!clause) return [];
  return [{ start: end, end: end + clause[0].length, text: '' }];
}

/** For modules that are too large or too new for the parser. */
async function scanImports(code: string): Promise<ScriptAnalysis> {
  const { init, parse } = await import('es-module-lexer');
  await init;
  const analysis: ScriptAnalysis = { edits: [], imports: [], hasOpenImport: false, mentions: [] };
  try {
    for (const found of parse(code)[0]) {
      if (found.type !== 'static' && found.type !== 'reexport-star') continue;
      const { specifier, start, end, importEnd } = found;
      analysis.imports.push({ specifier, start: start - 1, end: end + 1, statementEnd: importEnd, dynamic: false });
    }
  } catch {
    // Not even that is possible. The browser will say what is wrong with it.
  }
  return analysis;
}

/** Makes the browser call the script by its place in the project. */
function named(code: string, url: string): string {
  return `${code}\n//# sourceURL=${url}`;
}

/** Where something in a module is in the project's own file. */
function locate({ source, origin, path }: Module, offset: number): SourceLocation {
  const { line, column } = positionAt(source.code, offset);
  const positions = new Positions();
  positions.add('', path, null, source.sourceMap);
  return positions.locate('', line + origin.line - 1, line === 1 ? column + origin.column - 1 : column)!;
}

function stylesOf(files: Map<string, FileContent>): Map<string, string> {
  const styles = new Map<string, string>();
  for (const [path, content] of files) if (extname(path) === '.css') styles.set(path, textOf(content)!);
  return styles;
}

function textOf(content: FileContent | undefined): string | undefined {
  return content instanceof Uint8Array ? new TextDecoder().decode(content) : content;
}

function isSame(a: unknown[], b: unknown[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}
