import { memo } from 'react';
import { ICONS, type IconName } from './icons';

interface IconProps {
  name: IconName;
  size?: number;
  className?: string;
}

/** Decorative by design: the control around it carries the label. */
export const Icon = memo(function Icon({ name, size = 18, className }: IconProps) {
  const shape: { d?: string; fill?: string } = ICONS[name];
  return (
    <svg
      viewBox="0 0 20 20"
      width={size}
      height={size}
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      style={{ flex: 'none' }}
    >
      {shape.d && <path d={shape.d} />}
      {shape.fill && <path d={shape.fill} fill="currentColor" stroke="none" />}
    </svg>
  );
});

export type { IconName };
