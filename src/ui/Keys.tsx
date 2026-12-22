import { Fragment } from 'react';
import styles from './Keys.module.css';

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

const MAC_NAMES: Record<string, string> = {
  Ctrl: '⌘',
  Alt: '⌥',
  Shift: '⇧',
  Enter: '↩',
  Backspace: '⌫',
};

/** "Ctrl+Shift+P" the way the user's keyboard says it. */
export function formatKeys(combo: string): string[] {
  const parts = combo.split(/\+(?!$)/);
  return isMac ? parts.map((part) => MAC_NAMES[part] ?? part) : parts;
}

/** Shows a shortcut. Chords are separated by a space: "Ctrl+K Ctrl+T". */
export function Keys({ combo, large }: { combo: string; large?: boolean }) {
  return (
    <span className={large ? styles.large : styles.keys}>
      {combo.split(' ').map((chord, index) => (
        <Fragment key={index}>
          {index > 0 && ' '}
          {formatKeys(chord).map((key) => (
            <kbd key={key}>{key}</kbd>
          ))}
        </Fragment>
      ))}
    </span>
  );
}
