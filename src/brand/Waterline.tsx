import { memo } from 'react';
import styles from './brand.module.css';

/** One wave is 28 wide, so sliding the strip by 28 loops without a seam. */
const WAVE = `M0 5${'q7-4.5 14 0t14 0'.repeat(110)}`;

/**
 * Calm above, paddling below: the line between the editor and the panel under
 * it. It lies still until code runs, then it ripples.
 */
export const Waterline = memo(function Waterline({ active }: { active: boolean }) {
  return (
    <span className={styles.waterline} data-active={active || undefined} aria-hidden="true">
      <svg className={styles.ripple} width="3080" height="10" focusable="false">
        <path d={WAVE} />
      </svg>
    </span>
  );
});
