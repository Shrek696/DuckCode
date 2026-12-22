import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from './Icon';
import { Keys } from './Keys';
import styles from './Menu.module.css';

export type MenuItem =
  | 'separator'
  | {
      label: string;
      icon?: IconName;
      /** Replaces the icon, for example with a file badge. */
      art?: ReactNode;
      keys?: string;
      /** Quieter text on the right. */
      hint?: string;
      disabled?: boolean;
      danger?: boolean;
      /** Makes it a checkable item. */
      checked?: boolean;
      items?: MenuItem[];
      onSelect?: () => void;
    };

export type MenuAnchor = { x: number; y: number } | DOMRect;

interface MenuProps {
  items: MenuItem[];
  anchor: MenuAnchor;
  onClose: () => void;
  /** Accessible name of the menu. */
  label: string;
  /** "end" lines up the right edges. */
  align?: 'start' | 'end';
  minWidth?: number;
  /** Lets a menu bar move to the neighbouring menu. */
  onSideways?: (direction: 1 | -1) => void;
  /** The element that opened the menu: pressing it again must not reopen. */
  opener?: HTMLElement | null;
}

/**
 * Menus hang from their opener like the sunglasses: straight on top, round
 * below. Rendered in the top layer, so they also work inside dialogs.
 */
export function Menu(props: MenuProps) {
  const host = document.querySelector('dialog[open]:last-of-type') ?? document.body;
  return createPortal(<MenuSurface {...props} />, host);
}

function MenuSurface({
  items,
  anchor,
  onClose,
  label,
  align = 'start',
  minWidth = 190,
  onSideways,
  opener,
  nested = false,
}: MenuProps & { nested?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(-1);
  const [open, setOpen] = useState<number | null>(null);
  const typed = useRef({ text: '', at: 0 });
  const restoreFocus = useRef<Element | null>(null);

  const enabled = items
    .map((item, index) => (item !== 'separator' && !item.disabled ? index : -1))
    .filter((index) => index >= 0);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    restoreFocus.current = document.activeElement;
    element.showPopover();
    const { width, height } = element.getBoundingClientRect();
    const rect = 'width' in anchor ? anchor : new DOMRect(anchor.x, anchor.y, 0, 0);
    let x = nested ? rect.right - 3 : align === 'end' ? rect.right - width : rect.left;
    let y = nested ? rect.top - 5 : rect.bottom + (rect.height ? 3 : 0);
    if (x + width > window.innerWidth - 6) {
      x = nested ? rect.left - width + 3 : window.innerWidth - width - 6;
    }
    if (y + height > window.innerHeight - 6) {
      const above = rect.top - height - 3;
      y = !nested && above > 6 ? above : Math.max(6, window.innerHeight - height - 6);
    }
    element.style.left = `${Math.round(Math.max(6, x))}px`;
    element.style.top = `${Math.round(y)}px`;
    element.focus({ preventScroll: true });
    return () => {
      const previous = restoreFocus.current;
      if (previous instanceof HTMLElement && previous.isConnected && element.contains(document.activeElement)) {
        previous.focus({ preventScroll: true });
      }
    };
  }, []);

  useEffect(() => {
    if (nested) return;
    const onDown = (event: PointerEvent): void => {
      const target = event.target as Element;
      if (target.closest?.('[data-menu]') || opener?.contains(target)) return;
      onClose();
    };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('blur', onClose);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('blur', onClose);
      window.removeEventListener('resize', onClose);
    };
  }, [nested, onClose, opener]);

  const choose = useCallback(
    (index: number) => {
      const item = items[index];
      if (!item || item === 'separator' || item.disabled) return;
      if (item.items) {
        setOpen(index);
        return;
      }
      onClose();
      item.onSelect?.();
    },
    [items, onClose],
  );

  const move = (step: 1 | -1): void => {
    if (enabled.length === 0) return;
    const at = enabled.indexOf(active);
    const next = at < 0 ? (step > 0 ? 0 : enabled.length - 1) : (at + step + enabled.length) % enabled.length;
    setActive(enabled[next]!);
    setOpen(null);
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    const item = active >= 0 ? items[active] : undefined;
    const handled = (): void => {
      event.preventDefault();
      event.stopPropagation();
    };
    switch (event.key) {
      case 'ArrowDown':
        handled();
        return move(1);
      case 'ArrowUp':
        handled();
        return move(-1);
      case 'Home':
        handled();
        return setActive(enabled[0] ?? -1);
      case 'End':
        handled();
        return setActive(enabled.at(-1) ?? -1);
      case 'Enter':
      case ' ':
        handled();
        return choose(active);
      case 'ArrowRight':
        handled();
        if (item && item !== 'separator' && item.items) setOpen(active);
        else onSideways?.(1);
        return;
      case 'ArrowLeft':
        handled();
        if (nested) onClose();
        else onSideways?.(-1);
        return;
      case 'Escape':
      case 'Tab':
        handled();
        return onClose();
    }
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      handled();
      const now = performance.now();
      typed.current.text = (now - typed.current.at < 600 ? typed.current.text : '') + event.key.toLowerCase();
      typed.current.at = now;
      const match = enabled.find((index) => {
        const candidate = items[index];
        return candidate !== 'separator' && candidate?.label.toLowerCase().startsWith(typed.current.text);
      });
      if (match !== undefined) setActive(match);
    }
  };

  const withMarks = items.some((item) => item !== 'separator' && (item.icon || item.art || item.checked !== undefined));

  return (
    <div
      ref={ref}
      popover="manual"
      data-menu=""
      role="menu"
      aria-label={label}
      tabIndex={-1}
      className={styles.menu}
      style={{ minWidth }}
      onKeyDown={onKeyDown}
      onContextMenu={(event) => event.preventDefault()}
    >
      {items.map((item, index) => {
        if (item === 'separator') return <hr key={index} className={styles.separator} />;
        const isOpen = open === index;
        return (
          <div
            key={index}
            role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
            aria-checked={item.checked}
            aria-disabled={item.disabled || undefined}
            aria-haspopup={item.items ? 'menu' : undefined}
            aria-expanded={item.items ? isOpen : undefined}
            className={styles.item}
            data-active={active === index || undefined}
            data-danger={item.danger || undefined}
            onPointerMove={() => {
              if (active !== index) setActive(item.disabled ? -1 : index);
              if (item.items && !item.disabled) setOpen(index);
              else if (open !== null) setOpen(null);
            }}
            onPointerLeave={() => !isOpen && setActive(-1)}
            onClick={() => choose(index)}
          >
            {withMarks && (
              <span className={styles.mark}>
                {item.art ?? (item.checked ? <Icon name="check" size={15} /> : item.icon ? <Icon name={item.icon} size={16} /> : null)}
              </span>
            )}
            <span className={styles.label}>{item.label}</span>
            {item.hint && <span className={styles.hint}>{item.hint}</span>}
            {item.keys && <Keys combo={item.keys} />}
            {item.items && <Icon name="chevron-right" size={14} className={styles.more} />}
            {item.items && isOpen && (
              <Submenu
                items={item.items}
                label={item.label}
                onClose={(everything) => {
                  setOpen(null);
                  if (everything) onClose();
                  else ref.current?.focus();
                }}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

function Submenu({
  items,
  label,
  onClose,
}: {
  items: MenuItem[];
  label: string;
  onClose: (everything: boolean) => void;
}) {
  const marker = useRef<HTMLSpanElement>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);
  useLayoutEffect(() => {
    setRect(marker.current?.closest('[aria-haspopup]')?.getBoundingClientRect() ?? null);
  }, []);
  const wrapped = items.map((item) =>
    item === 'separator' || item.items
      ? item
      : { ...item, onSelect: () => { onClose(true); item.onSelect?.(); } },
  );
  return (
    <span
      ref={marker}
      onClick={(event) => event.stopPropagation()}
      onPointerMove={(event) => event.stopPropagation()}
    >
      {rect && <MenuSurface nested items={wrapped} label={label} anchor={rect} onClose={() => onClose(false)} />}
    </span>
  );
}

/** State for a menu that opens from a button or from a right click. */
export function useMenu() {
  const [state, setState] = useState<{ anchor: MenuAnchor; opener: HTMLElement | null } | null>(null);
  const close = useCallback(() => setState(null), []);
  const openAt = useCallback((x: number, y: number) => setState({ anchor: { x, y }, opener: null }), []);
  const toggleFrom = useCallback((element: HTMLElement) => {
    setState((previous) => (previous ? null : { anchor: element.getBoundingClientRect(), opener: element }));
  }, []);
  return { state, close, openAt, toggleFrom, isOpen: state !== null };
}
