import { useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { Duck } from '../brand/Duck';
import styles from './layout.module.css';

interface ResizerProps {
  /** "x" moves left and right, "y" moves up and down. */
  axis: 'x' | 'y';
  label: string;
  value: number;
  min: number;
  max: number;
  /** True when dragging towards the start makes the panel larger. */
  inverted?: boolean;
  onChange: (value: number) => void;
  /** Double click. */
  onReset?: () => void;
  children?: ReactNode;
}

/** A separator that can be dragged, or moved with the arrow keys. */
export function Resizer({ axis, label, value, min, max, inverted, onChange, onReset, children }: ResizerProps) {
  const drag = useRef<{ start: number; value: number } | null>(null);
  const direction = inverted ? -1 : 1;
  const clamp = (next: number): number => Math.round(Math.min(max, Math.max(min, next)));

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { start: axis === 'x' ? event.clientX : event.clientY, value };
    // Frames swallow pointer events, so the page ignores them while dragging.
    document.documentElement.dataset.resizing = axis;
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (!drag.current) return;
    const position = axis === 'x' ? event.clientX : event.clientY;
    onChange(clamp(drag.current.value + (position - drag.current.start) * direction));
  };
  const end = (): void => {
    drag.current = null;
    delete document.documentElement.dataset.resizing;
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    const size = event.shiftKey ? 60 : 16;
    const keys = axis === 'x' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
    const index = keys.indexOf(event.key);
    if (index < 0) return;
    event.preventDefault();
    onChange(clamp(value + (index === 0 ? -size : size) * direction));
  };

  return (
    <div
      role="separator"
      aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'}
      aria-label={label}
      aria-valuenow={Math.round(value)}
      aria-valuemin={min}
      aria-valuemax={Math.round(max)}
      tabIndex={0}
      className={styles.resizer}
      data-axis={axis}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onLostPointerCapture={end}
      onKeyDown={onKeyDown}
      onDoubleClick={onReset}
    >
      {children}
    </div>
  );
}

interface EmptyStateProps {
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
  /** The duck only appears where there is room for it. */
  duck?: boolean;
}

/** An empty place that says what belongs there and how to fill it. */
export function EmptyState({ title, children, actions, duck }: EmptyStateProps) {
  return (
    <div className={styles.empty}>
      {duck && (
        <div className={styles.pond}>
          <Duck size={84} />
          <span />
        </div>
      )}
      <h3>{title}</h3>
      {children && <div className={styles.emptyText}>{children}</div>}
      {actions && <div className={styles.emptyActions}>{actions}</div>}
    </div>
  );
}

interface ProgressProps {
  label: string;
  /** 0 to 1, or null when the total is unknown. */
  value: number | null;
}

export function Progress({ label, value }: ProgressProps) {
  return (
    <div
      className={styles.progress}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value === null ? undefined : Math.round(value * 100)}
      data-unknown={value === null || undefined}
    >
      <span style={value === null ? undefined : { transform: `scaleX(${value})` }} />
    </div>
  );
}
