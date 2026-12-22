import type { editor as MonacoEditor, IRange } from 'monaco-editor/editor/editor.api.js';
import { use, useEffect, useRef, useState } from 'react';
import { getEditor, registerEditor, type EditorService } from '../app/editor-service';
import { runtimes } from '../app/engine';
import { useRuns } from '../app/runs';
import { languageById } from '../editor/languages';
import { codeFontStack, prefersReducedMotion, useSettings, type Settings } from '../settings/settings';
import { Menu, useMenu } from '../ui/Menu';
import { basename } from '../vfs/paths';
import styles from './CodeEditor.module.css';
import { editorMenu } from './editor-menu';
import { useEditorStatus } from './StatusBar';
import { focusFile, getViewState, setBreakpoints, setViewState, toggleBreakpoint, useReveal, useWorkspace } from './workspace';

interface CodeEditorProps {
  group: string;
  path: string;
}

/** One Monaco instance per group. Switching files swaps the model, not the editor. */
export function CodeEditor({ group, path }: CodeEditorProps) {
  const service = use(getEditor());
  const { monaco, documents } = service;
  const container = useRef<HTMLDivElement>(null);
  const [editor, setEditor] = useState<MonacoEditor.IStandaloneCodeEditor | null>(null);
  const settings = useSettings();
  const reveal = useReveal((state) => state[group]);
  const menu = useMenu();
  const shownPath = useRef<string | null>(null);

  useEffect(() => {
    const instance = monaco.editor.create(container.current!, {
      ...optionsFrom(useSettings.getState()),
      model: null,
      automaticLayout: true,
      contextmenu: false,
      fixedOverflowWidgets: true,
      glyphMargin: false,
      bracketPairColorization: { enabled: false },
      guides: { indentation: true, highlightActiveIndentation: true, bracketPairs: false },
      renderLineHighlight: 'all',
      renderLineHighlightOnlyWhenFocus: true,
      occurrencesHighlight: 'singleFile',
      showFoldingControls: 'mouseover',
      foldingHighlight: false,
      linkedEditing: true,
      scrollbar: { verticalScrollbarSize: 11, horizontalScrollbarSize: 11, useShadows: false },
      overviewRulerBorder: false,
      padding: { top: 10, bottom: 14 },
      lineNumbersMinChars: 4,
      lineDecorationsWidth: 14,
      suggest: { showStatusBar: false, preview: false },
      stickyScroll: { maxLineCount: 4 },
      unicodeHighlight: { nonBasicASCII: false },
      ariaLabel: 'Code',
    });
    const unregister = registerEditor(group, instance);
    // A second editor and the next visit continue where this one was.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const rememberSoon = (): void => {
      clearTimeout(timer);
      timer = setTimeout(() => remember(instance, group, shownPath.current), 250);
    };
    const listeners = [
      instance.onDidFocusEditorWidget(() => {
        if (shownPath.current) focusFile(group, shownPath.current);
      }),
      instance.onDidScrollChange(rememberSoon),
      instance.onDidChangeCursorSelection(rememberSoon),
    ];
    setEditor(instance);
    return () => {
      clearTimeout(timer);
      remember(instance, group, shownPath.current);
      for (const listener of listeners) listener.dispose();
      unregister();
      instance.setModel(null);
      instance.dispose();
    };
  }, [group, monaco]);

  // Another file came to the front, or this one moved to a new place.
  useEffect(() => {
    if (!editor) return;
    if (shownPath.current && shownPath.current !== path) remember(editor, group, shownPath.current);
    const model = documents.open(path);
    shownPath.current = path;
    if (editor.getModel() !== model) {
      editor.setModel(model);
      const state = getViewState(group, path) as MonacoEditor.ICodeEditorViewState | undefined;
      if (state) editor.restoreViewState(state);
    }
    editor.updateOptions({ ariaLabel: `${basename(path)}, code` });
  }, [editor, documents, group, path]);

  useEffect(() => {
    editor?.updateOptions(optionsFrom(settings));
  }, [editor, settings]);

  // Someone asked for a line: a search result, an error, a definition.
  useEffect(() => {
    if (!editor || !reveal || reveal.path !== path) return;
    const { location, focus } = reveal;
    if (location) {
      const { line, column = 1, endLine = line, endColumn = column } = location;
      const range: IRange = { startLineNumber: line, startColumn: column, endLineNumber: endLine, endColumn };
      editor.setSelection(range);
      editor.revealRangeInCenterIfOutsideViewport(range, monaco.editor.ScrollType.Immediate);
    }
    if (focus) editor.focus();
    useReveal.setState({ [group]: undefined });
  }, [editor, reveal, path, group, monaco]);

  useStatus(editor, group, path);
  useBreakpoints(editor, service, path);
  usePausedLine(editor, service, path);

  return (
    <>
      <div
        ref={container}
        className={styles.editor}
        onContextMenu={(event) => {
          event.preventDefault();
          menu.openAt(event.clientX, event.clientY);
        }}
      />
      {menu.state && editor && (
        <Menu label="Editor" items={editorMenu(path)} anchor={menu.state.anchor} onClose={menu.close} minWidth={260} />
      )}
    </>
  );
}

function remember(editor: MonacoEditor.IStandaloneCodeEditor, group: string, path: string | null): void {
  if (path && editor.getModel()) setViewState(group, path, editor.saveViewState());
}

function optionsFrom(settings: Settings): MonacoEditor.IEditorOptions & MonacoEditor.IGlobalEditorOptions {
  const animate = !prefersReducedMotion();
  return {
    fontFamily: codeFontStack(settings.fontFamily),
    fontSize: settings.fontSize,
    lineHeight: Math.round(settings.fontSize * settings.lineHeight),
    fontLigatures: settings.ligatures,
    tabSize: settings.tabSize,
    insertSpaces: settings.insertSpaces,
    wordWrap: settings.wordWrap ? 'on' : 'off',
    minimap: { enabled: settings.minimap, renderCharacters: false, showSlider: 'mouseover', maxColumn: 90 },
    lineNumbers: settings.lineNumbers,
    stickyScroll: { enabled: settings.stickyScroll },
    renderWhitespace: settings.showWhitespace ? 'all' : 'selection',
    smoothScrolling: animate,
    cursorBlinking: animate ? 'smooth' : 'solid',
    cursorSmoothCaretAnimation: animate ? 'explicit' : 'off',
  };
}

/** Tells the status bar where the cursor is. */
function useStatus(editor: MonacoEditor.IStandaloneCodeEditor | null, group: string, path: string): void {
  const isActive = useWorkspace((state) => state.layout.activeGroup === group);
  useEffect(() => {
    if (!editor || !isActive) return;
    const update = (): void => {
      const model = editor.getModel();
      const position = editor.getPosition();
      const selections = editor.getSelections() ?? [];
      if (!model || !position) return useEditorStatus.setState({ status: null });
      const { tabSize, insertSpaces } = model.getOptions();
      useEditorStatus.setState({
        status: {
          path,
          line: position.lineNumber,
          column: position.column,
          selected: selections.reduce((sum, selection) => sum + model.getValueLengthInRange(selection), 0),
          cursors: selections.length,
          language: languageById(model.getLanguageId()).name,
          tabSize,
          insertSpaces,
          lineEnding: model.getEOL() === '\n' ? 'LF' : 'CRLF',
        },
      });
    };
    update();
    const listeners = [
      editor.onDidChangeCursorSelection(update),
      editor.onDidChangeModel(update),
      editor.onDidChangeModelLanguage(update),
      editor.onDidChangeModelOptions(update),
    ];
    return () => {
      for (const listener of listeners) listener.dispose();
      if (useEditorStatus.getState().status?.path === path) useEditorStatus.setState({ status: null });
    };
  }, [editor, isActive, path]);
}

/** The line a paused program is about to run. */
function usePausedLine(editor: MonacoEditor.IStandaloneCodeEditor | null, { monaco }: EditorService, path: string): void {
  const frame = useRuns((state) => state.runs.findLast((run) => run.pause)?.pause?.frames[0]);
  const line = frame?.path === path ? frame.line : null;
  useEffect(() => {
    if (!editor || line === null) return;
    const marks = editor.createDecorationsCollection([
      {
        range: new monaco.Range(line, 1, line, 1),
        options: { isWholeLine: true, className: styles.paused!, glyphMarginClassName: styles.arrow! },
      },
    ]);
    return () => marks.clear();
  }, [editor, monaco, line]);
}

/** Breakpoints exist only where a real debugger stands behind them. */
function useBreakpoints(editor: MonacoEditor.IStandaloneCodeEditor | null, { monaco }: EditorService, path: string): void {
  const lines = useWorkspace((state) => state.breakpoints[path]);
  const supported = runtimes().forPath(path)?.debugger ?? false;

  useEffect(() => {
    editor?.updateOptions({ glyphMargin: supported });
  }, [editor, supported]);

  useEffect(() => {
    if (!editor || !supported) return;
    const { GUTTER_GLYPH_MARGIN, GUTTER_LINE_NUMBERS } = monaco.editor.MouseTargetType;
    const hint = editor.createDecorationsCollection();
    const listeners = [
      editor.onMouseDown((event) => {
        if (event.target.type !== GUTTER_GLYPH_MARGIN && event.target.type !== GUTTER_LINE_NUMBERS) return;
        if (event.event.leftButton && event.target.position) toggleBreakpoint(path, event.target.position.lineNumber);
      }),
      editor.onMouseMove((event) => {
        const line = event.target.type === GUTTER_GLYPH_MARGIN ? event.target.position?.lineNumber : undefined;
        hint.set(line ? [{ range: new monaco.Range(line, 1, line, 1), options: { glyphMarginClassName: styles.hint! } }] : []);
      }),
      editor.onMouseLeave(() => hint.clear()),
    ];
    return () => {
      hint.clear();
      for (const listener of listeners) listener.dispose();
    };
  }, [editor, monaco, path, supported]);

  // The marks move along while the text above them changes.
  useEffect(() => {
    if (!editor || !supported) return;
    const marks = editor.createDecorationsCollection(
      (lines ?? []).map((line) => ({
        range: new monaco.Range(line, 1, line, 1),
        options: {
          glyphMarginClassName: styles.breakpoint!,
          glyphMarginHoverMessage: { value: 'Breakpoint' },
          stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
        },
      })),
    );
    const listener = editor.onDidChangeModelContent(() => {
      const moved = marks.getRanges().map((range) => range.startLineNumber);
      if (moved.join() !== (lines ?? []).join()) setBreakpoints(path, moved);
    });
    return () => {
      listener.dispose();
      marks.clear();
    };
  }, [editor, monaco, path, lines, supported]);
}
