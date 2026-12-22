import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import { IconButton } from './Button';
import { Icon, type IconName } from './Icon';
import styles from './toast.module.css';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface ToastOptions {
  tone?: ToastTone;
  title: string;
  detail?: string;
  /** One action, such as "Undo". */
  action?: { label: string; run: () => void };
  /** Milliseconds, or 0 to stay until dismissed. Errors stay longer by default. */
  duration?: number;
}

interface Toast extends ToastOptions {
  id: number;
  tone: ToastTone;
}

interface ToastState {
  toasts: Toast[];
}

const useToasts = create<ToastState>(() => ({ toasts: [] }));
let nextId = 1;

export function toast(options: ToastOptions): number {
  const id = nextId++;
  const entry: Toast = { ...options, id, tone: options.tone ?? 'info' };
  useToasts.setState((state) => ({ toasts: [...state.toasts.slice(-3), entry] }));
  return id;
}

export function dismissToast(id: number): void {
  useToasts.setState((state) => ({ toasts: state.toasts.filter((entry) => entry.id !== id) }));
}

const ICON: Record<ToastTone, IconName> = {
  info: 'info',
  success: 'check',
  warning: 'warning',
  error: 'error',
};

export function ToastLayer() {
  const toasts = useToasts((state) => state.toasts);
  const ref = useRef<HTMLDivElement>(null);

  // Re-entering the top layer keeps toasts above a dialog that opened later.
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (element.matches(':popover-open')) element.hidePopover();
    if (toasts.length > 0) element.showPopover();
  }, [toasts]);

  return (
    <div ref={ref} popover="manual" className={styles.layer} role="region" aria-label="Notifications">
      {toasts.map((entry) => (
        <ToastCard key={entry.id} toast={entry} />
      ))}
    </div>
  );
}

function ToastCard({ toast: entry }: { toast: Toast }) {
  const { id, tone } = entry;
  const duration = entry.duration ?? (tone === 'error' ? 9000 : entry.action ? 7000 : 4200);
  const timer = useRef(0);

  const start = (): void => {
    if (duration > 0) timer.current = window.setTimeout(() => dismissToast(id), duration);
  };
  const pause = (): void => window.clearTimeout(timer.current);

  useEffect(() => {
    start();
    return pause;
  }, []);

  return (
    <div
      className={styles.toast}
      data-tone={tone}
      role={tone === 'error' ? 'alert' : 'status'}
      onPointerEnter={pause}
      onPointerLeave={start}
      onFocus={pause}
      onBlur={start}
    >
      <Icon name={ICON[tone]} size={18} className={styles.icon} />
      <div className={styles.text}>
        <strong>{entry.title}</strong>
        {entry.detail && <p>{entry.detail}</p>}
        {entry.action && (
          <button
            type="button"
            className={styles.action}
            onClick={() => {
              dismissToast(id);
              entry.action?.run();
            }}
          >
            {entry.action.label}
          </button>
        )}
      </div>
      <IconButton icon="close" label="Dismiss" size={15} onClick={() => dismissToast(id)} className={styles.close} />
    </div>
  );
}
