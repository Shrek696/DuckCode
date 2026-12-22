/** Parts of Monaco that ship without type declarations. */

declare module 'monaco-editor/languages/definitions/*.js' {
  export const conf: import('monaco-editor/editor/editor.api.js').languages.LanguageConfiguration;
}

declare module 'monaco-editor/languages/features/typescript/tsMode.js' {
  import type { IDisposable, languages, Uri } from 'monaco-editor/editor/editor.api.js';
  import type {
    LanguageServiceDefaults,
    TypeScriptWorker,
  } from 'monaco-editor/languages/features/typescript/register.js';

  type WorkerAccessor = (...uris: Uri[]) => Promise<TypeScriptWorker>;

  export class WorkerManager implements IDisposable {
    constructor(modeId: string, defaults: LanguageServiceDefaults);
    getLanguageServiceWorker(...uris: Uri[]): Promise<TypeScriptWorker>;
    dispose(): void;
  }
  export class LibFiles {
    constructor(worker: WorkerAccessor);
  }
  type Adapter<T> = new (worker: WorkerAccessor) => T;
  type LibAdapter<T> = new (libFiles: LibFiles, worker: WorkerAccessor) => T;

  export const SuggestAdapter: Adapter<languages.CompletionItemProvider>;
  export const SignatureHelpAdapter: Adapter<languages.SignatureHelpProvider>;
  export const QuickInfoAdapter: Adapter<languages.HoverProvider>;
  export const DocumentHighlightAdapter: Adapter<languages.DocumentHighlightProvider>;
  export const OutlineAdapter: Adapter<languages.DocumentSymbolProvider>;
  export const FormatAdapter: Adapter<languages.DocumentRangeFormattingEditProvider>;
  export const CodeActionAdaptor: Adapter<languages.CodeActionProvider>;
  export const DefinitionAdapter: LibAdapter<languages.DefinitionProvider>;
  export const ReferenceAdapter: LibAdapter<languages.ReferenceProvider>;
  export const RenameAdapter: LibAdapter<languages.RenameProvider>;
  export function flattenDiagnosticMessageText(message: unknown, newLine: string): string;
}
