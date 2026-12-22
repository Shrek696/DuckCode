import { useEffect, useId, useRef, type ReactNode } from 'react';
import { IconButton } from './Button';
import styles from './Dialog.module.css';

interface DialogProps {
  title: string;
  /** One or two sentences under the title. */
  description?: ReactNode;
  onClose: () => void;
  children?: ReactNode;
  footer?: ReactNode;
  width?: number;
  /** Fixed height, for dialogs whose content changes while open. */
  height?: number;
  /** Removes the padding around the content. */
  flush?: boolean;
  /** Runs when the form is submitted with Enter or the primary button. */
  onSubmit?: () => void;
  /** "alertdialog" for confirmations that need an answer. */
  role?: 'dialog' | 'alertdialog';
}

/**
 * Built on the native dialog element: focus stays inside, Escape closes it,
 * the page behind is inert, and focus returns to where it came from.
 */
export function Dialog({
  title,
  description,
  onClose,
  children,
  footer,
  width = 460,
  height,
  flush,
  onSubmit,
  role = 'dialog',
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || dialog.open) return;
    const previous = document.activeElement;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => {
      dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog
      ref={ref}
      role={role}
      className={styles.dialog}
      style={{ width, height }}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onCancel={(event) => {
        // Escape inside a menu closes the menu, not the dialog under it.
        event.preventDefault();
        if (!ref.current?.querySelector('[data-menu]')) close.current();
      }}
      onPointerDown={(event) => {
        if (event.target === ref.current) close.current();
      }}
    >
      <form
        className={styles.body}
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit?.();
        }}
      >
        <header className={styles.header}>
          <div>
            <h2 id={titleId}>{title}</h2>
            {description && (
              <p id={descriptionId} className={styles.description}>
                {description}
              </p>
            )}
          </div>
          <IconButton icon="close" label="Close" onClick={() => close.current()} className={styles.close} />
        </header>
        {children && <div className={flush ? styles.flush : styles.content}>{children}</div>}
        {footer && <footer className={styles.footer}>{footer}</footer>}
      </form>
    </dialog>
  );
}
