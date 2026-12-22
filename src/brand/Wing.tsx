import { memo } from 'react';
import styles from './brand.module.css';

export type WingMood = 'idle' | 'running' | 'success' | 'failure' | 'stopped';

/** The curve of the wing in the logo, and what becomes of it. */
const CURVES: Record<Exclude<WingMood, 'running'>, string> = {
  idle: 'M3 7C8 7 14 7 21 7',
  stopped: 'M3 7C8 7 14 7 21 7',
  success: 'M3 4.5C7.5 11.2 14.5 11.8 21 3.5',
  failure: 'M3 10.5C7.5 3.8 14.5 3.2 21 11.5',
};

/**
 * The duck's wing as a status line: flat at rest, paddling while code runs, a
 * smile when it worked and a frown when it didn't. Always next to words.
 */
export const Wing = memo(function Wing({ mood, size = 22 }: { mood: WingMood; size?: number }) {
  return (
    <svg
      viewBox="0 0 24 14"
      width={size}
      height={(size * 14) / 24}
      className={styles.wing}
      data-mood={mood}
      aria-hidden="true"
      focusable="false"
    >
      {mood === 'running' ? (
        <path className={styles.paddle} d="M-13 7q4-6.5 8 0t8 0 8 0 8 0 8 0 8 0" />
      ) : (
        <path d={CURVES[mood]} style={{ d: `path("${CURVES[mood]}")` }} />
      )}
    </svg>
  );
});
