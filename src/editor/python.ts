import * as monaco from 'monaco-editor/editor/editor.api.js';
import type { PythonProblem, PythonRequest } from './python.worker';
import { WorkerClient } from './worker-client';

/**
 * Python support in the editor: Ruff finds problems and formats, and a short
 * list of built-ins is offered while typing. There is no type inference, and
 * the interface doesn't claim there is.
 */
const OWNER = 'ruff';
const DELAY = 400;

const client = new WorkerClient<PythonRequest>(
  () => new Worker(new URL('./python.worker.ts', import.meta.url), { type: 'module', name: 'ruff' }),
);
const fixes = new WeakMap<monaco.editor.ITextModel, { problem: PythonProblem; marker: monaco.editor.IMarkerData }[]>();

const KEYWORDS = (
  'False None True and as assert async await break case class continue def del elif else except finally for from ' +
  'global if import in is lambda match nonlocal not or pass raise return try type while with yield'
).split(' ');
const BUILTINS = (
  'abs aiter all anext any ascii bin bool breakpoint bytearray bytes callable chr classmethod compile complex ' +
  'delattr dict dir divmod enumerate eval exec filter float format frozenset getattr globals hasattr hash help hex ' +
  'id input int isinstance issubclass iter len list locals map max memoryview min next object oct open ord pow ' +
  'print property range repr reversed round set setattr slice sorted staticmethod str sum super tuple type vars zip'
).split(' ');
const EXCEPTIONS = (
  'ArithmeticError AssertionError AttributeError EOFError Exception FileExistsError FileNotFoundError ImportError ' +
  'IndexError IsADirectoryError KeyError KeyboardInterrupt LookupError ModuleNotFoundError NameError ' +
  'NotImplementedError OSError OverflowError PermissionError RecursionError RuntimeError StopIteration SyntaxError ' +
  'TimeoutError TypeError UnicodeDecodeError UnicodeEncodeError ValueError ZeroDivisionError'
).split(' ');
const MODULES = (
  'argparse array ast asyncio base64 bisect calendar cmath collections colorsys contextlib copy csv dataclasses ' +
  'datetime decimal difflib enum fractions functools glob gzip hashlib heapq html io itertools json logging math ' +
  'operator os pathlib pickle pprint random re secrets shutil sqlite3 statistics string struct sys tempfile ' +
  'textwrap time timeit traceback types typing unittest urllib uuid xml zipfile zoneinfo'
).split(' ');

export function setUpPython(): void {
  monaco.languages.onLanguageEncountered('python', () => {
    monaco.languages.registerCompletionItemProvider('python', { provideCompletionItems });
    monaco.languages.registerCodeActionProvider('python', { provideCodeActions }, { providedCodeActionKinds: ['quickfix'] });
  });
  monaco.editor.onDidCreateModel(watch);
  monaco.editor.getModels().forEach(watch);
}

export function formatPython(source: string, indentWidth: number, insertSpaces: boolean): Promise<string> {
  return client.call({ type: 'format', source, indentWidth, insertSpaces });
}

function watch(model: monaco.editor.ITextModel): void {
  if (model.getLanguageId() !== 'python') return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = async (): Promise<void> => {
    const version = model.getVersionId();
    const problems = await client.call<PythonProblem[]>({ type: 'check', source: model.getValue() }).catch(() => []);
    if (model.isDisposed() || model.getVersionId() !== version) return;
    const entries = problems.map((problem) => ({ problem, marker: toMarker(problem) }));
    fixes.set(model, entries);
    monaco.editor.setModelMarkers(model, OWNER, entries.map((entry) => entry.marker));
  };
  const schedule = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => void check(), DELAY);
  };
  model.onDidChangeContent(schedule);
  model.onWillDispose(() => {
    clearTimeout(timer);
    monaco.editor.setModelMarkers(model, OWNER, []);
  });
  void check();
}

/** Syntax errors and undefined names stop a program. The rest is advice. */
function toMarker(problem: PythonProblem): monaco.editor.IMarkerData {
  const { code } = problem;
  const isError = code === null || code === 'invalid-syntax' || code.startsWith('E9') || /^F(82[123]|7\d\d|50\d)$/.test(code);
  return {
    severity: isError ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning,
    message: problem.message,
    source: 'Ruff',
    ...(code && code !== 'invalid-syntax' && { code }),
    startLineNumber: problem.startLine,
    startColumn: problem.startColumn,
    endLineNumber: problem.endLine,
    endColumn: problem.endColumn,
    tags: problem.unnecessary ? [monaco.MarkerTag.Unnecessary] : [],
  };
}

function provideCodeActions(
  model: monaco.editor.ITextModel,
  range: monaco.Range,
): monaco.languages.ProviderResult<monaco.languages.CodeActionList> {
  const actions = (fixes.get(model) ?? [])
    .filter(({ problem, marker }) => problem.fix && monaco.Range.areIntersectingOrTouching(marker, range))
    .map(({ problem, marker }): monaco.languages.CodeAction => ({
      title: problem.fix!.title,
      kind: 'quickfix',
      diagnostics: [marker],
      isPreferred: true,
      edit: {
        edits: problem.fix!.edits.map((edit) => ({
          resource: model.uri,
          versionId: model.getVersionId(),
          textEdit: {
            range: new monaco.Range(edit.startLine, edit.startColumn, edit.endLine, edit.endColumn),
            text: edit.text,
          },
        })),
      },
    }));
  return { actions, dispose: () => undefined };
}

function provideCompletionItems(
  model: monaco.editor.ITextModel,
  position: monaco.Position,
): monaco.languages.CompletionList {
  const before = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
  const word = model.getWordUntilPosition(position);
  // Members of an object would be a guess, and guesses are worse than nothing.
  if (before.slice(0, word.startColumn - 1).endsWith('.')) return { suggestions: [] };
  const range = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
  const { CompletionItemKind } = monaco.languages;
  const item = (label: string, kind: monaco.languages.CompletionItemKind, detail: string) => ({
    label, kind, detail, insertText: label, range,
  });
  if (/^\s*(import|from)\s+[\w, ]*$/.test(before) && !/^\s*from\s+\S+\s/.test(before)) {
    return { suggestions: MODULES.map((name) => item(name, CompletionItemKind.Module, 'Standard library')) };
  }
  return {
    suggestions: [
      ...KEYWORDS.map((name) => item(name, CompletionItemKind.Keyword, 'Keyword')),
      ...BUILTINS.map((name) => item(name, CompletionItemKind.Function, 'Built-in')),
      ...EXCEPTIONS.map((name) => item(name, CompletionItemKind.Class, 'Built-in exception')),
    ],
  };
}
