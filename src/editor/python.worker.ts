import init, { PositionEncoding, Workspace, type Diagnostic } from '@astral-sh/ruff-wasm-web';
import wasmUrl from '@astral-sh/ruff-wasm-web/ruff_wasm_bg.wasm?url';
import { serve } from './worker-client';

export type PythonRequest =
  | { type: 'check'; source: string }
  | { type: 'format'; source: string; indentWidth: number; insertSpaces: boolean };

/** Lines and columns are 1-based, columns count UTF-16 units. */
export interface PythonProblem {
  code: string | null;
  message: string;
  unnecessary: boolean;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
  fix: { title: string; edits: PythonEdit[] } | null;
}

export interface PythonEdit {
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
  text: string;
}

const ready = init({ module_or_path: wasmUrl });
const workspaces = new Map<string, Workspace>();

function workspace(indentWidth: number, insertSpaces: boolean): Workspace {
  const key = `${indentWidth}|${insertSpaces}`;
  let found = workspaces.get(key);
  if (!found) {
    found = new Workspace(
      {
        'target-version': 'py314',
        'line-length': 100,
        'indent-width': indentWidth,
        lint: { select: ['E4', 'E7', 'E9', 'F'], 'allowed-confusables': [] },
        format: { 'indent-style': insertSpaces ? 'space' : 'tab' },
      },
      PositionEncoding.Utf16,
    );
    workspaces.set(key, found);
  }
  return found;
}

serve<PythonRequest>(async (request) => {
  await ready;
  if (request.type === 'format') {
    return workspace(request.indentWidth, request.insertSpaces).format(request.source);
  }
  return (workspace(4, true).check(request.source) as Diagnostic[]).map(toProblem);
});

function toProblem(diagnostic: Diagnostic): PythonProblem {
  const { fix } = diagnostic;
  return {
    code: diagnostic.code,
    message: diagnostic.message,
    unnecessary: diagnostic.tags?.includes('unnecessary') ?? false,
    startLine: diagnostic.start_location.row,
    startColumn: diagnostic.start_location.column,
    endLine: diagnostic.end_location.row,
    endColumn: diagnostic.end_location.column,
    fix: fix && {
      title: fix.message ?? 'Fix this problem',
      edits: fix.edits.map((edit) => ({
        startLine: edit.location.row,
        startColumn: edit.location.column,
        endLine: edit.end_location.row,
        endColumn: edit.end_location.column,
        text: edit.content ?? '',
      })),
    },
  };
}
