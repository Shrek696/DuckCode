import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import styles from './Button.module.css';
import { Icon, type IconName } from './Icon';
import { tip, type TipSide } from './Tooltip';

type NativeButton = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'>;

export interface ButtonProps extends NativeButton {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  icon?: IconName;
  busy?: boolean;
  submit?: boolean;
  children: ReactNode;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  busy,
  submit,
  children,
  className,
  disabled,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={submit ? 'submit' : 'button'}
      className={[styles.button, styles[variant], styles[size], className].filter(Boolean).join(' ')}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...rest}
    >
      {icon && <Icon name={icon} size={size === 'lg' ? 19 : 17} />}
      <span className={styles.label}>{children}</span>
    </button>
  );
}

export interface IconButtonProps extends NativeButton {
  icon: IconName;
  /** Read by screen readers and shown as the tooltip. */
  label: string;
  /** Shortcut shown in the tooltip, for example "Ctrl+B". */
  keys?: string;
  /** For toggles. */
  active?: boolean;
  size?: number;
  tipSide?: TipSide;
  ref?: Ref<HTMLButtonElement>;
}

export function IconButton({
  icon,
  label,
  keys,
  active,
  size = 18,
  tipSide = 'bottom',
  className,
  ...rest
}: IconButtonProps) {
  return (
    <button
      type="button"
      className={[styles.icon, className].filter(Boolean).join(' ')}
      aria-label={label}
      aria-pressed={active}
      {...tip(label, keys, tipSide)}
      {...rest}
    >
      <Icon name={icon} size={size} />
    </button>
  );
}
