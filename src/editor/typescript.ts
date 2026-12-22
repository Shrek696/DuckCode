import * as monaco from 'monaco-editor/editor/editor.api.js';
import {
  javascriptDefaults,
  typescriptDefaults,
  type Diagnostic as TsDiagnostic,
  type ModeConfiguration,
  type TypeScriptWorker,
} from 'monaco-editor/languages/features/typescript/register.js';
import type { Diagnostic } from '../shared/types';
import { compilerOptions } from './tsconfig';
import { toPath, toUri } from './uris';

/**
 * One TypeScript language service for .js, .jsx, .ts and .tsx.
 *
 * Monaco would start a separate one for JavaScript and look at each file by
 * itself. Here all four share a worker that always knows every script of the
 * project, so imports, renames and errors work across files.
 */
const LANGUAGES = ['typescript', 'typescriptreact', 'javascript'];
const OWNER = 'typescript';
const VALIDATE_DELAY = 350;

const OFF: ModeConfiguration = {
  completionItems: false,
  hovers: false,
  documentSymbols: false,
  definitions: false,
  references: false,
  documentHighlights: false,
  rename: false,
  diagnostics: false,
  documentRangeFormattingEdits: false,
  signatureHelp: false,
  onTypeFormattingEdits: false,
  codeActions: false,
  inlayHints: false,
};

type Mode = typeof import('monaco-editor/languages/features/typescript/tsMode.js');

let started: Promise<{ worker: (...uris: monaco.Uri[]) => Promise<TypeScriptWorker>; mode: Mode }> | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let generation = 0;

export function isScript(model: monaco.editor.ITextModel): boolean {
  return LANGUAGES.includes(model.getLanguageId());
}

/** Script and JSON models of the project. TypeScript's own library files don't count. */
function projectModels(): monaco.editor.ITextModel[] {
  return monaco.editor
    .getModels()
    .filter((model) => model.uri.scheme === 'file' && !isLibrary(model.uri) && (isScript(model) || model.getLanguageId() === 'json'));
}

/** lib.dom.d.ts and friends, which "go to definition" opens. */
export function isLibrary(uri: monaco.Uri): boolean {
  return /^\/lib(\.[a-z0-9.]+)?\.d\.ts$/.test(uri.path);
}

function start() {
  started ??= import('monaco-editor/languages/features/typescript/tsMode.js').then((mode) => {
    const manager = new mode.WorkerManager('typescript', typescriptDefaults);
    const worker = (...uris: monaco.Uri[]): Promise<TypeScriptWorker> =>
      manager.getLanguageServiceWorker(...projectModels().map((model) => model.uri), ...uris);
    const libFiles = new mode.LibFiles(worker);
    const { languages } = monaco;
    for (const id of LANGUAGES) {
      languages.registerCompletionItemProvider(id, new mode.SuggestAdapter(worker));
      languages.registerSignatureHelpProvider(id, new mode.SignatureHelpAdapter(worker));
      languages.registerHoverProvider(id, new mode.QuickInfoAdapter(worker));
      languages.registerDocumentHighlightProvider(id, new mode.DocumentHighlightAdapter(worker));
      languages.registerDocumentSymbolProvider(id, new mode.OutlineAdapter(worker));
      languages.registerDocumentRangeFormattingEditProvider(id, new mode.FormatAdapter(worker));
      languages.registerCodeActionProvider(id, new mode.CodeActionAdaptor(worker));
      languages.registerDefinitionProvider(id, new mode.DefinitionAdapter(libFiles, worker));
      languages.registerReferenceProvider(id, new mode.ReferenceAdapter(libFiles, worker));
      languages.registerRenameProvider(id, new mode.RenameAdapter(libFiles, worker));
    }
    return { worker, mode };
  });
  return started;
}

/** Prepares the service. The worker itself starts with the first script file. */
export function setUpTypeScript(programGlobals: string): void {
  typescriptDefaults.setModeConfiguration(OFF);
  javascriptDefaults.setModeConfiguration(OFF);
  typescriptDefaults.setCompilerOptions(compilerOptions(null));
  if (programGlobals) typescriptDefaults.addExtraLib(programGlobals, 'file:///duckcode-globals.d.ts');

  for (const id of LANGUAGES) monaco.languages.onLanguageEncountered(id, () => void start());
  monaco.editor.onDidCreateModel(watch);
  monaco.editor.getModels().forEach(watch);
}

function watch(model: monaco.editor.ITextModel): void {
  if (model.uri.scheme !== 'file' || isLibrary(model.uri)) return;
  if (!isScript(model) && model.getLanguageId() !== 'json') return;
  scheduleValidation();
  model.onDidChangeContent(scheduleValidation);
  model.onWillDispose(() => {
    monaco.editor.setModelMarkers(model, OWNER, []);
    scheduleValidation();
  });
}

export function setTsConfig(source: string | null): void {
  typescriptDefaults.setCompilerOptions(compilerOptions(source));
  scheduleValidation();
}

/** A change in one file can break another, so everything is checked again. */
function scheduleValidation(): void {
  clearTimeout(timer);
  timer = setTimeout(() => void validate(), VALIDATE_DELAY);
}

async function validate(): Promise<void> {
  const run = ++generation;
  const models = projectModels().filter(isScript);
  if (models.length === 0) return;
  const { worker, mode } = await start();
  const client = await worker();
  // What the user looks at comes first.
  models.sort((a, b) => Number(b.isAttachedToEditor()) - Number(a.isAttachedToEditor()));
  for (const model of models) {
    if (run !== generation) return;
    if (model.isDisposed()) continue;
    const name = model.uri.toString();
    const version = model.getVersionId();
    try {
      const [syntactic, semantic, hints] = await Promise.all([
        client.getSyntacticDiagnostics(name),
        client.getSemanticDiagnostics(name),
        model.isAttachedToEditor() ? client.getSuggestionDiagnostics(name) : [],
      ]);
      if (model.isDisposed() || model.getVersionId() !== version) continue;
      // Suggestions are only worth showing when they grey something out.
      const wanted = [...syntactic, ...semantic, ...hints.filter((d) => d.reportsUnnecessary || d.reportsDeprecated)];
      monaco.editor.setModelMarkers(model, OWNER, wanted.map((d) => toMarker(model, d, mode)));
    } catch {
      // The file left the project while it was being checked.
    }
  }
}

function toMarker(model: monaco.editor.ITextModel, diagnostic: TsDiagnostic, mode: Mode): monaco.editor.IMarkerData {
  const start = model.getPositionAt(diagnostic.start ?? 0);
  const end = model.getPositionAt((diagnostic.start ?? 0) + (diagnostic.length || 1));
  const tags: monaco.MarkerTag[] = [];
  if (diagnostic.reportsUnnecessary) tags.push(monaco.MarkerTag.Unnecessary);
  if (diagnostic.reportsDeprecated) tags.push(monaco.MarkerTag.Deprecated);
  const severity = [
    monaco.MarkerSeverity.Warning,
    monaco.MarkerSeverity.Error,
    monaco.MarkerSeverity.Hint,
    monaco.MarkerSeverity.Info,
  ][diagnostic.category]!;
  return {
    severity,
    startLineNumber: start.lineNumber,
    startColumn: start.column,
    endLineNumber: end.lineNumber,
    endColumn: end.column,
    message: mode.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
    code: String(diagnostic.code),
    source: 'TypeScript',
    tags,
  };
}

/** Errors TypeScript finds in these files, for the terminal. */
export async function typeCheck(paths: string[]): Promise<Diagnostic[]> {
  const { worker, mode } = await start();
  const client = await worker();
  const found: Diagnostic[] = [];
  for (const path of paths) {
    const model = monaco.editor.getModel(toUri(path));
    if (!model || !isScript(model)) continue;
    const name = model.uri.toString();
    const results = await Promise.all([client.getSyntacticDiagnostics(name), client.getSemanticDiagnostics(name)]);
    for (const diagnostic of results.flat()) {
      const marker = toMarker(model, diagnostic, mode);
      found.push({
        path: toPath(model.uri),
        line: marker.startLineNumber,
        column: marker.startColumn,
        endLine: marker.endLineNumber,
        endColumn: marker.endColumn,
        severity: diagnostic.category === 1 ? 'error' : diagnostic.category === 0 ? 'warning' : 'info',
        message: marker.message,
        source: 'TypeScript',
        code: `TS${diagnostic.code}`,
      });
    }
  }
  return found;
}
