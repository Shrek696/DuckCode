import type { editor as MonacoEditor } from 'monaco-editor/editor/editor.api.js';
import { getTheme } from '../design/themes';
import { loadCodeFont } from '../settings/fonts';
import { codeFontStack, useSettings } from '../settings/settings';
import type { Diagnostic } from '../shared/types';
import { toast } from '../ui/toast';
import { basename } from '../vfs/paths';
import { keepFile, openFile, useWorkspace } from '../workbench/workspace';
import { forgetProblemsOf, resetProblems, setEditorProblems, useProblems } from './problems';
import { currentProject, onProjectClose, useProjectStore } from './project';
import { useRuns } from './runs';

/** Brings Monaco up when the first file opens, and connects it to the app. */

type EditorModule = typeof import('../editor');
export type Documents = InstanceType<EditorModule['Documents']>;
export interface EditorService extends EditorModule {
  documents: Documents;
}

const RUN_OWNER = 'run';

let moduleLoading: Promise<EditorModule> | null = null;
let service: { projectId: string; ready: Promise<EditorService>; documents: Documents | null } | null = null;

/** Starts the download early, for example while someone reads a dialog. */
export function preloadEditor(): Promise<EditorModule> {
  moduleLoading ??= (async () => {
    const [editor, { PROGRAM_GLOBALS }] = await Promise.all([import('../editor'), import('../runtime/program-globals')]);
    editor.configureMonaco(PROGRAM_GLOBALS);
    followSettings(editor);
    followMarkers(editor);
    openOtherFiles(editor);
    return editor;
  })();
  moduleLoading.catch(() => {
    moduleLoading = null;
  });
  return moduleLoading;
}

/** The editor for the open project. The same promise as long as it stays open. */
export function getEditor(): Promise<EditorService> {
  const { meta, fs } = currentProject();
  if (service?.projectId === meta.id) return service.ready;

  const ready = preloadEditor().then((editor): EditorService => {
    const documents = new editor.Documents(fs, {
      dirtyChanged: (dirty) => useWorkspace.setState({ dirty }),
      edited: (path) => {
        keepFile(path);
        forgetProblemsOf(path);
      },
      conflict: (path, reload) =>
        toast({
          tone: 'warning',
          title: `${basename(path)} was changed by something else`,
          detail: 'Your unsaved edits are still here. Saving replaces the other version.',
          action: { label: 'Load the other version', run: reload },
          duration: 0,
        }),
      saveFailed: (path, message) =>
        toast({ tone: 'error', title: `${basename(path)} could not be saved`, detail: message }),
    });
    editor.setFormattingHost({
      config: () => ['/.prettierrc', '/.prettierrc.json'].filter((path) => fs.exists(path)).map((path) => fs.readText(path))[0] ?? null,
      failed: (path, message) =>
        toast({ tone: 'warning', title: `${basename(path)} could not be formatted`, detail: message }),
    });
    // Names of tables and columns, once there is a database to ask.
    editor.setSqlSchemaSource(() =>
      currentProject().meta.settings.database || useRuns.getState().runs.some((run) => run.runtime === 'sql')
        ? import('./engine').then(({ runtimes }) => runtimes().sql.schema())
        : Promise.resolve([]),
    );
    if (service) service.documents = documents;
    return { ...editor, documents };
  });
  service = { projectId: meta.id, ready, documents: null };
  ready.catch(() => {
    service = null;
  });

  onProjectClose(async () => {
    const closing = service;
    service = null;
    const { documents } = closing ? await closing.ready.catch(() => ({ documents: null })) : { documents: null };
    documents?.saveAll();
    documents?.dispose();
    editors.clear();
    resetProblems();
  });
  return ready;
}

/** The buffers, if the editor is already there. Nothing is unsaved before that. */
export function openDocuments(): Documents | null {
  return service?.documents ?? null;
}

export function saveAll(): void {
  openDocuments()?.saveAll();
}

/* ------------------------------------------------- Editors on screen ------ */

const editors = new Map<string, MonacoEditor.IStandaloneCodeEditor>();

export function registerEditor(group: string, editor: MonacoEditor.IStandaloneCodeEditor): () => void {
  editors.set(group, editor);
  return () => {
    if (editors.get(group) === editor) editors.delete(group);
  };
}

export function activeEditor(): MonacoEditor.IStandaloneCodeEditor | null {
  return editors.get(useWorkspace.getState().layout.activeGroup) ?? null;
}

/** Runs one of Monaco's own actions, such as "editor.action.rename". */
export function runEditorAction(id: string): void {
  const editor = activeEditor();
  if (!editor) return;
  editor.focus();
  // Edits like undo have no action entry and go through the command service.
  const action = editor.getAction(id);
  if (action) void action.run();
  else editor.trigger('duckcode', id, null);
}

/* -------------------------------------------------------- Connections ----- */

function followSettings(editor: EditorModule): void {
  const applyTheme = (): void => editor.applyEditorTheme(getTheme(useSettings.getState().theme));
  applyTheme();
  const measure = (): void => {
    const { fontFamily, fontSize } = useSettings.getState();
    // Monaco measures letters once. It has to look again when the font arrives.
    void loadCodeFont(fontFamily)
      .then(() => document.fonts.load(`${fontSize}px ${codeFontStack(fontFamily)}`))
      .then(() => editor.monaco.editor.remeasureFonts());
  };
  measure();
  useSettings.subscribe((settings, previous) => {
    if (settings.theme !== previous.theme) applyTheme();
    if (settings.fontFamily !== previous.fontFamily) measure();
  });
}

/** Marks from the language services go to the problems list, and run errors into the editor. */
function followMarkers({ monaco, isLibrary, toPath, toUri }: EditorModule): void {
  const SEVERITY = {
    [monaco.MarkerSeverity.Error]: 'error',
    [monaco.MarkerSeverity.Warning]: 'warning',
    [monaco.MarkerSeverity.Info]: 'info',
    [monaco.MarkerSeverity.Hint]: 'hint',
  } as const;

  monaco.editor.onDidChangeMarkers((uris) => {
    const { fs } = useProjectStore.getState();
    for (const uri of uris) {
      if (uri.scheme !== 'file' || isLibrary(uri)) continue;
      const path = toPath(uri);
      const markers = fs?.exists(path) ? monaco.editor.getModelMarkers({ resource: uri }) : [];
      setEditorProblems(
        path,
        markers
          .filter((marker) => marker.owner !== RUN_OWNER)
          .map(
            (marker): Diagnostic => ({
              path,
              line: marker.startLineNumber,
              column: marker.startColumn,
              endLine: marker.endLineNumber,
              endColumn: marker.endColumn,
              severity: SEVERITY[marker.severity],
              message: marker.message,
              source: marker.source ?? SOURCES[marker.owner] ?? marker.owner,
              ...(marker.code && { code: typeof marker.code === 'string' ? marker.code : marker.code.value }),
            }),
          ),
      );
    }
  });

  const show = (model: MonacoEditor.ITextModel): void => {
    const path = toPath(model.uri);
    const { run, preview } = useProblems.getState();
    const markers = [...run, ...preview]
      .filter((problem) => problem.path === path && problem.line <= model.getLineCount())
      .map((problem): MonacoEditor.IMarkerData => {
        const { line, column } = problem;
        const end = problem.endLine
          ? { lineNumber: problem.endLine, column: problem.endColumn ?? model.getLineMaxColumn(problem.endLine) }
          : { lineNumber: line, column: model.getLineMaxColumn(line) };
        return {
          severity: problem.severity === 'error' ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning,
          startLineNumber: line,
          startColumn: problem.endLine ? column : Math.max(column, model.getLineFirstNonWhitespaceColumn(line)),
          endLineNumber: end.lineNumber,
          endColumn: end.column,
          message: problem.message,
          source: problem.source,
          ...(problem.code && { code: problem.code }),
        };
      });
    monaco.editor.setModelMarkers(model, RUN_OWNER, markers);
  };
  monaco.editor.onDidCreateModel(show);
  useProblems.subscribe((state, previous) => {
    if (state.run === previous.run && state.preview === previous.preview) return;
    const paths = new Set([...state.run, ...state.preview, ...previous.run, ...previous.preview].map((p) => p.path));
    for (const path of paths) {
      const model = monaco.editor.getModel(toUri(path));
      if (model) show(model);
    }
  });
}

const SOURCES: Record<string, string> = { css: 'CSS', scss: 'SCSS', less: 'Less', json: 'JSON', html: 'HTML' };

/** "Go to definition" may lead to another file. */
function openOtherFiles({ monaco, toPath }: EditorModule): void {
  monaco.editor.registerEditorOpener({
    openCodeEditor(source, resource, target) {
      const path = toPath(resource);
      const start = target && ('startLineNumber' in target ? { line: target.startLineNumber, column: target.startColumn } : { line: target.lineNumber, column: target.column });
      if (useProjectStore.getState().fs?.exists(path)) {
        openFile(path, { location: start });
        return true;
      }
      // TypeScript's own declarations open in a window over the code.
      source.focus();
      return false;
    },
  });
}
