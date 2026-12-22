import type { ReactNode } from 'react';
import styles from './SideHeader.module.css';

export function SideHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className={styles.header}>
      <h2 className="truncate">{title}</h2>
      {children && <div>{children}</div>}
    </header>
  );
}
