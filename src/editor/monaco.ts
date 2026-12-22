/**
 * Loads and configures Monaco. Everything that touches Monaco is reached
 * through this module, which is imported lazily: the welcome screen and the
 * workspace frame appear without it.
 */
import * as monaco from 'monaco-editor/editor/editor.api.js';
import 'monaco-editor/features/bracketMatching/register.js';
import 'monaco-editor/features/caretOperations/register.js';
import 'monaco-editor/features/clipboard/register.js';
import 'monaco-editor/features/codeAction/register.js';
import 'monaco-editor/features/codeEditor/register.js';
import 'monaco-editor/features/codicon/register.js';
import 'monaco-editor/features/colorPicker/register.js';
import 'monaco-editor/features/comment/register.js';
import 'monaco-editor/features/cursorUndo/register.js';
import 'monaco-editor/features/dnd/register.js';
import 'monaco-editor/features/documentSymbols/register.js';
import 'monaco-editor/features/find/register.js';
import 'monaco-editor/features/folding/register.js';
import 'monaco-editor/features/format/register.js';
import 'monaco-editor/features/gotoError/register.js';
import 'monaco-editor/features/gotoSymbol/register.js';
import 'monaco-editor/features/hover/register.js';
import 'monaco-editor/features/inPlaceReplace/register.js';
import 'monaco-editor/features/indentation/register.js';
import 'monaco-editor/features/insertFinalNewLine/register.js';
import 'monaco-editor/features/lineSelection/register.js';
import 'monaco-editor/features/linesOperations/register.js';
import 'monaco-editor/features/linkedEditing/register.js';
import 'monaco-editor/features/links/register.js';
import 'monaco-editor/features/longLinesHelper/register.js';
import 'monaco-editor/features/middleScroll/register.js';
import 'monaco-editor/features/multicursor/register.js';
import 'monaco-editor/features/parameterHints/register.js';
import 'monaco-editor/features/quickOutline/register.js';
import 'monaco-editor/features/readOnlyMessage/register.js';
import 'monaco-editor/features/referenceSearch/register.js';
import 'monaco-editor/features/rename/register.js';
import 'monaco-editor/features/smartSelect/register.js';
import 'monaco-editor/features/snippet/register.js';
import 'monaco-editor/features/stickyScroll/register.js';
// The feature called "suggest" leaves out the completion list itself.
import 'monaco-editor/editor/contrib/suggest/browser/suggestController.js';
import 'monaco-editor/features/suggest/register.js';
import 'monaco-editor/features/toggleTabFocusMode/register.js';
import 'monaco-editor/features/tokenization/register.js';
import 'monaco-editor/features/unicodeHighlighter/register.js';
import 'monaco-editor/features/unusualLineTerminators/register.js';
import 'monaco-editor/features/wordHighlighter/register.js';
import 'monaco-editor/features/wordOperations/register.js';
import 'monaco-editor/features/wordPartOperations/register.js';
import { cssDefaults, lessDefaults, scssDefaults } from 'monaco-editor/languages/features/css/register.js';
import { htmlDefaults } from 'monaco-editor/languages/features/html/register.js';
import { jsonDefaults } from 'monaco-editor/languages/features/json/register.js';
import CssWorker from 'monaco-editor/languages/features/css/css.worker.js?worker';
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import HtmlWorker from 'monaco-editor/languages/features/html/html.worker.js?worker';
import JsonWorker from 'monaco-editor/languages/features/json/json.worker.js?worker';
import TypeScriptWorker from 'monaco-editor/languages/features/typescript/ts.worker.js?worker';
import type { Theme } from '../design/themes';
import { editorTheme } from './editor-theme';
import { setUpFormatting } from './formatting';
import { applySyntaxColors, registerLanguages } from './highlighter';
import { setUpPython } from './python';
import { setUpSql } from './sql';
import { setUpTypeScript } from './typescript';
import './monaco.css';

self.MonacoEnvironment = {
  getWorker(_moduleId: string, label: string) {
    switch (label) {
      case 'typescript':
      case 'javascript':
        return new TypeScriptWorker({ name: 'typescript' });
      case 'css':
      case 'scss':
      case 'less':
        return new CssWorker({ name: 'css' });
      case 'html':
        return new HtmlWorker({ name: 'html' });
      case 'json':
        return new JsonWorker({ name: 'json' });
      default:
        return new EditorWorker({ name: 'editor' });
    }
  },
};

let configured = false;

export function configureMonaco(programGlobals: string): void {
  if (configured) return;
  configured = true;
  registerLanguages();

  // Prettier formats these, so all languages follow the same settings.
  const withoutFormatting = <T extends object>(modes: T): T => ({
    ...modes,
    documentFormattingEdits: false,
    documentRangeFormattingEdits: false,
  });
  for (const defaults of [cssDefaults, scssDefaults, lessDefaults, jsonDefaults, htmlDefaults]) {
    defaults.setModeConfiguration(withoutFormatting(defaults.modeConfiguration));
  }
  // Its own tokenizer would take over from the grammar and mix up the colours.
  jsonDefaults.setModeConfiguration({ ...jsonDefaults.modeConfiguration, tokens: false });
  jsonDefaults.setDiagnosticsOptions({ validate: true, enableSchemaRequest: false, schemaValidation: 'warning' });

  setUpTypeScript(programGlobals);
  setUpPython();
  setUpSql();
  setUpFormatting();
}

export function applyEditorTheme(theme: Theme): void {
  const name = `duckcode-${theme.id}`;
  monaco.editor.defineTheme(name, editorTheme(theme));
  monaco.editor.setTheme(name);
  applySyntaxColors(theme);
}

export { monaco };
