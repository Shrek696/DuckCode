import * as monaco from 'monaco-editor/editor/editor.api.js';
import type { FormatRequest } from './format.worker';
import { LANGUAGES } from './languages';
import { formatPython } from './python';
import { toPath } from './uris';
import { WorkerClient } from './worker-client';

const client = new WorkerClient<FormatRequest>(
  () => new Worker(new URL('./format.worker.ts', import.meta.url), { type: 'module', name: 'formatter' }),
);

/** Set by the open project. Lets a .prettierrc decide the style. */
let readConfig: () => string | null = () => null;
let report: (path: string, message: string) => void = () => undefined;

export function setFormattingHost(host: {
  config: () => string | null;
  failed: (path: string, message: string) => void;
}): void {
  readConfig = host.config;
  report = host.failed;
}

export function setUpFormatting(): void {
  for (const { id, formatter } of LANGUAGES) {
    if (!formatter) continue;
    monaco.languages.registerDocumentFormattingEditProvider(id, {
      displayName: formatter === 'ruff' ? 'Ruff' : formatter === 'sql' ? 'SQL Formatter' : 'Prettier',
      async provideDocumentFormattingEdits(model, options) {
        const source = model.getValue();
        const path = toPath(model.uri);
        try {
          const text =
            formatter === 'ruff'
              ? await formatPython(source, options.tabSize, options.insertSpaces)
              : await client.call<string>({
                  language: id,
                  path,
                  source,
                  tabSize: options.tabSize,
                  insertSpaces: options.insertSpaces,
                  config: readConfig(),
                });
          // Monaco reduces this to the lines that really change.
          return text === source ? [] : [{ range: model.getFullModelRange(), text }];
        } catch (error) {
          report(path, firstLine(error));
          return [];
        }
      },
    });
  }
}

function firstLine(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).split('\n')[0]!;
}
