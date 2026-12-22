import { memo } from 'react';
import styles from './brand.module.css';
import { DUCK_COLORS, DUCK_PATHS, DUCK_VIEWBOX } from './duck-paths';

interface DuckProps {
  /** Width in CSS pixels. */
  size?: number;
  /** Lets light run over the sunglasses once, when the duck appears. */
  glint?: boolean;
  className?: string;
  /** Give it a name when it stands alone, leave it out when text is next to it. */
  label?: string;
}

/** The DuckCode duck, exactly as in the original artwork. */
export const Duck = memo(function Duck({ size = 24, glint, className, label }: DuckProps) {
  return (
    <svg
      viewBox={DUCK_VIEWBOX}
      width={size}
      className={className}
      fillRule="evenodd"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
      style={{ flex: 'none', display: 'block' }}
    >
      <path fill={DUCK_COLORS.navy} d={DUCK_PATHS.outline} />
      <path fill={DUCK_COLORS.yellow} d={DUCK_PATHS.body} />
      <path fill={DUCK_COLORS.orange} d={DUCK_PATHS.wing} />
      <path fill={DUCK_COLORS.orange} d={DUCK_PATHS.beak} />
      <path fill={DUCK_COLORS.lens} d={DUCK_PATHS.glasses} />
      <path fill={DUCK_COLORS.cyan} d={DUCK_PATHS.glints} className={glint ? styles.glint : undefined} />
    </svg>
  );
});

export function Wordmark({ size = 24 }: { size?: number }) {
  return (
    <span className={styles.wordmark} style={{ fontSize: size * 0.78 }}>
      <Duck size={size * 1.25} />
      DuckCode
    </span>
  );
}
