import { XtermSession } from './session';
import type { TerminalAppearance, TerminalHost, TerminalSession } from './types';

/** Opens a shell on the files of a project. It runs before it is attached to the page. */
export function createTerminal(host: TerminalHost, appearance: TerminalAppearance): TerminalSession {
  return new XtermSession(host, appearance);
}
