import { useMemo, useState } from 'react';
import { plural } from '../app/text';
import type { Diagnostic } from '../shared/types';
import { FileIcon } from '../ui/FileIcon';
import { Icon } from '../ui/Icon';
import { EmptyState } from '../ui/layout';
import { basename, dirname } from '../vfs/paths';
import styles from './ProblemsView.module.css';
import { openFile } from './workspace';

export function ProblemsView({ problems }: { problems: Diagnostic[] }) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const files = useMemo(() => {
    const byPath = new Map<string, Diagnostic[]>();
    for (const problem of problems) byPath.set(problem.path, [...(byPath.get(problem.path) ?? []), problem]);
    return [...byPath];
  }, [problems]);

  if (files.length === 0) {
    return (
      <EmptyState title="No problems found">
        Errors from the editor, from programs that ran and from the preview are collected here.
      </EmptyState>
    );
  }
  return (
    <div className={styles.list}>
      {files.map(([path, list]) => (
        <section key={path}>
          <button
            type="button"
            className={styles.file}
            aria-expanded={!closed.has(path)}
            onClick={() =>
              setClosed((previous) => {
                const next = new Set(previous);
                if (!next.delete(path)) next.add(path);
                return next;
              })
            }
          >
            <Icon name="chevron-right" size={13} />
            <FileIcon path={path} size={16} />
            <strong>{basename(path)}</strong>
            <span>{dirname(path).slice(1)}</span>
            <small>{plural(list.length, 'problem')}</small>
          </button>
          {!closed.has(path) && (
            <ul>
              {list.map((problem, index) => (
                <li key={index}>
                  <button
                    type="button"
                    data-severity={problem.severity}
                    onClick={() =>
                      openFile(path, {
                        location: { line: problem.line, column: problem.column, endLine: problem.endLine, endColumn: problem.endColumn },
                      })
                    }
                  >
                    <Icon name={problem.severity === 'error' ? 'error' : problem.severity === 'warning' ? 'warning' : 'info'} size={15} />
                    <span className={styles.message}>{problem.message}</span>
                    <span className={styles.source}>
                      {problem.source}
                      {problem.code && ` ${problem.code}`}
                    </span>
                    <span className={styles.place}>
                      {problem.line}:{problem.column}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
