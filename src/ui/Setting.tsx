import type { ReactNode } from 'react';
import styles from './Setting.module.css';

interface SettingProps {
  title: string;
  description?: ReactNode;
  /** The control on the right. */
  children: ReactNode;
}

/** One line of a settings page: what it is, what it does, and the control. */
export function Setting({ title, description, children }: SettingProps) {
  return (
    <div className={styles.setting}>
      <div>
        <strong>{title}</strong>
        {description && <p>{description}</p>}
      </div>
      <div className={styles.control}>{children}</div>
    </div>
  );
}
