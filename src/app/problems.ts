import { useMemo } from 'react';
import { create } from 'zustand';
import type { Diagnostic, Severity } from '../shared/types';

/**
 * Everything that is wrong with the project, from three directions: the
 * editor's language services, the last program that ran and the preview.
 */
interface ProblemsState {
  editor: Readonly<Record<string, readonly Diagnostic[]>>;
  run: readonly Diagnostic[];
  preview: readonly Diagnostic[];
}

const EMPTY: ProblemsState = { editor: {}, run: [], preview: [] };

export const useProblems = create<ProblemsState>(() => EMPTY);

export function setEditorProblems(path: string, diagnostics: Diagnostic[]): void {
  useProblems.setState(({ editor }) => {
    if (diagnostics.length === 0 && !editor[path]) return {};
    const { [path]: _, ...others } = editor;
    return { editor: diagnostics.length > 0 ? { ...others, [path]: diagnostics } : others };
  });
}

export function addProblem(kind: 'run' | 'preview', diagnostic: Diagnostic): void {
  useProblems.setState((state) => ({ [kind]: [...state[kind].slice(-499), diagnostic] }));
}

export function clearProblems(kind: 'run' | 'preview'): void {
  if (useProblems.getState()[kind].length > 0) useProblems.setState({ [kind]: [] });
}

/** After an edit the reported lines may no longer be right. */
export function forgetProblemsOf(path: string): void {
  const { run, preview } = useProblems.getState();
  const others = (list: readonly Diagnostic[]): readonly Diagnostic[] =>
    list.some((entry) => entry.path === path) ? list.filter((entry) => entry.path !== path) : list;
  const next = { run: others(run), preview: others(preview) };
  if (next.run !== run || next.preview !== preview) useProblems.setState(next);
}

export function resetProblems(): void {
  useProblems.setState(EMPTY);
}

const RANK: Record<Severity, number> = { error: 0, warning: 1, info: 2, hint: 3 };

/** One list without repeats: TypeScript and the bundler often see the same thing. */
export function mergeProblems({ editor, run, preview }: ProblemsState): Diagnostic[] {
  const seen = new Set<string>();
  return [...Object.values(editor).flat(), ...run, ...preview]
    .filter((entry) => {
      if (entry.severity === 'hint') return false;
      const key = `${entry.path}:${entry.line}:${entry.message}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort(
      (a, b) =>
        a.path.localeCompare(b.path) || RANK[a.severity] - RANK[b.severity] || a.line - b.line || a.column - b.column,
    );
}

export function useProblemList(): Diagnostic[] {
  const state = useProblems();
  return useMemo(() => mergeProblems(state), [state]);
}

export function countProblems(list: Diagnostic[]): { errors: number; warnings: number } {
  return {
    errors: list.filter((entry) => entry.severity === 'error').length,
    warnings: list.filter((entry) => entry.severity === 'warning').length,
  };
}

/** The worst problem of each file and of every folder above it, for the explorer. */
export function useProblemPaths(): ReadonlyMap<string, 'error' | 'warning'> {
  const list = useProblemList();
  return useMemo(() => {
    const marks = new Map<string, 'error' | 'warning'>();
    for (const { path, severity } of list) {
      if (severity !== 'error' && severity !== 'warning') continue;
      for (let at = path; at !== ''; at = at.slice(0, at.lastIndexOf('/'))) {
        if (marks.get(at) !== 'error') marks.set(at, severity);
      }
    }
    return marks;
  }, [list]);
}
