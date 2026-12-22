import { COMMANDS } from './commands';
import { isDialogOpen } from './dialogs';

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

/** Keys that sit in different places on different keyboards are found by position. */
const BY_POSITION: Record<string, string> = { '`': 'Backquote', '\\': 'Backslash' };
const NAMES: Record<string, string> = { Up: 'ArrowUp', Down: 'ArrowDown', Left: 'ArrowLeft', Right: 'ArrowRight', Space: ' ' };

type KeyPress = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>;

/** Does this key press mean "Ctrl+Shift+P"? */
export function matches(event: KeyPress, combo: string, mac = isMac): boolean {
  const parts = combo.split(/\+(?!$)/);
  const key = parts.pop()!;
  const ctrl = parts.includes('Ctrl');
  if ((mac ? event.metaKey : event.ctrlKey) !== ctrl) return false;
  if ((mac ? event.ctrlKey : event.metaKey) || event.shiftKey !== parts.includes('Shift')) return false;
  if (event.altKey !== parts.includes('Alt')) return false;
  if (BY_POSITION[key]) return event.code === BY_POSITION[key];
  if (/^[A-Z]$/.test(key)) {
    // Alt turns letters into other characters on some keyboards and on a Mac.
    return event.key.toUpperCase() === key || (event.altKey && event.code === `Key${key}`);
  }
  if (/^[0-9]$/.test(key)) return event.code === `Digit${key}`;
  return event.key === (NAMES[key] ?? key);
}

const bound = COMMANDS.filter((command) => !command.editor && command.keys?.length);

/**
 * One listener for the whole app, ahead of the editor and the terminal. It only
 * takes the shortcuts that are in the list and leaves the browser its own.
 */
export function startKeyboard(): void {
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.defaultPrevented || event.isComposing || (event.repeat && event.key === 'Enter')) return;
      const command = bound.find((candidate) => candidate.keys!.some((keys) => matches(event, keys)));
      if (!command || command.enabled?.() === false) return;
      if (isDialogOpen()) return;
      // The search fields use Alt with a letter for their own switches.
      if (event.altKey && (event.target as Element | null)?.closest?.('.find-widget, [data-own-keys]')) return;
      event.preventDefault();
      event.stopPropagation();
      command.run();
    },
    { capture: true },
  );
}
