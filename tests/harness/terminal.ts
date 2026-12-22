import type { RuntimeManager } from '../../src/runtime/types';
import type { Diagnostic, FileSnapshot, SourceLocation } from '../../src/shared/types';
import { getTheme, type ThemeId } from '../../src/design/themes';
import { createTerminal } from '../../src/terminal';
import type { TerminalSession } from '../../src/terminal/types';
import { MemoryFs } from '../../src/vfs/memory-fs';

/** A terminal on the page, with a host that writes down what it is asked for. */
export interface OpenTerminal {
  session: TerminalSession;
  fs: MemoryFs;
  opened: { path: string; location?: SourceLocation }[];
  previews: (string | null)[];
  tracked: string[];
  element: HTMLElement;
  close(): void;
}

export interface TerminalOptions {
  projectId?: string;
  width?: number;
  height?: number;
  theme?: ThemeId;
  diagnostics?: Diagnostic[];
  attach?: boolean;
}

let current: OpenTerminal | null = null;

export function openTerminal(manager: RuntimeManager, files: FileSnapshot, options: TerminalOptions = {}): OpenTerminal {
  current?.close();
  const { projectId = 'terminal-test', width = 800, height = 400, theme = 'duck-dark', diagnostics = [], attach = true } = options;
  const { ansi, ui, highContrast } = getTheme(theme);
  const element = document.createElement('div');
  element.style.cssText = `width:${width}px;height:${height}px`;
  document.body.append(element);
  const fs = new MemoryFs(projectId, files);
  const opened: OpenTerminal['opened'] = [];
  const previews: (string | null)[] = [];
  const tracked: string[] = [];
  const session = createTerminal(
    {
      fs,
      runtimes: manager,
      projectName: 'pond',
      networkAllowed: () => false,
      sqlDatabase: () => null,
      limits: () => ({}),
      breakpoints: () => [],
      saveAll: () => Promise.resolve(),
      openFile: (path, location) => opened.push({ path, ...(location && { location }) }),
      openPreview: (entry) => previews.push(entry ?? null),
      typeCheck: () => Promise.resolve(diagnostics),
      onRun: (_, commandLine) => tracked.push(commandLine),
    },
    {
      theme: { ...ansi, background: ui.surface, foreground: ansi.white },
      fontFamily: 'monospace',
      fontSize: 14,
      lineHeight: 1.35,
      cursorBlink: false,
      minimumContrast: highContrast ? 7 : 4.5,
    },
  );
  if (attach) session.attach(element);
  current = {
    session, fs, opened, previews, tracked, element,
    close() {
      session.dispose();
      element.remove();
      current = null;
    },
  };
  return current;
}
