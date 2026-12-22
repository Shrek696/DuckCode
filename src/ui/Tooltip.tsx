import { useEffect, useRef, useState } from 'react';
import { Keys } from './Keys';
import styles from './Tooltip.module.css';

export type TipSide = 'top' | 'bottom' | 'right' | 'left';

/** Attributes that give any element a tooltip. */
export function tip(text: string, keys?: string, side: TipSide = 'bottom') {
  return { 'data-tip': text, 'data-tip-keys': keys, 'data-tip-side': side };
}

interface Shown {
  text: string;
  keys?: string;
  side: TipSide;
  rect: DOMRect;
}

const DELAY = 420;
/** Moving to a neighbour right after a tooltip closed shows the next at once. */
const WARM = 500;

/**
 * One tooltip for the whole app, driven by `data-tip` attributes, so thousands
 * of rows and buttons cost nothing. It lives in the top layer, above dialogs.
 */
export function TooltipLayer() {
  const [shown, setShown] = useState<Shown | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let timer = 0;
    let closedAt = 0;
    let current: Element | null = null;

    const open = (target: HTMLElement, immediate: boolean): void => {
      if (target === current) return;
      current = target;
      window.clearTimeout(timer);
      const show = (): void => {
        if (!target.isConnected || target.getAttribute('aria-expanded') === 'true') return;
        setShown({
          text: target.dataset.tip ?? '',
          keys: target.dataset.tipKeys,
          side: (target.dataset.tipSide as TipSide) ?? 'bottom',
          rect: target.getBoundingClientRect(),
        });
      };
      if (immediate || performance.now() - closedAt < WARM) show();
      else timer = window.setTimeout(show, DELAY);
    };
    const close = (): void => {
      window.clearTimeout(timer);
      if (current) closedAt = performance.now();
      current = null;
      setShown(null);
    };
    const find = (event: Event): HTMLElement | null =>
      event.target instanceof Element ? event.target.closest<HTMLElement>('[data-tip]') : null;

    const onOver = (event: PointerEvent): void => {
      if (event.pointerType === 'touch') return;
      const target = find(event);
      if (target) open(target, false);
      else if (current) close();
    };
    const onFocus = (event: FocusEvent): void => {
      const target = find(event);
      if (target?.matches(':focus-visible')) open(target, true);
    };
    const onDown = (): void => {
      close();
      closedAt = 0;
    };

    document.addEventListener('pointerover', onOver);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', close);
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', close, true);
    window.addEventListener('blur', close);
    window.addEventListener('wheel', close, { passive: true });
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('pointerover', onOver);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', close);
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', close, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('wheel', close);
    };
  }, []);

  useEffect(() => {
    const element = ref.current;
    if (!element || !shown) return;
    element.showPopover();
    const { width, height } = element.getBoundingClientRect();
    const { rect, side } = shown;
    const gap = 7;
    let x = rect.left + rect.width / 2 - width / 2;
    let y = rect.bottom + gap;
    if (side === 'right') {
      x = rect.right + gap;
      y = rect.top + rect.height / 2 - height / 2;
    } else if (side === 'left') {
      x = rect.left - width - gap;
      y = rect.top + rect.height / 2 - height / 2;
    } else if (side === 'top' || y + height > window.innerHeight - 4) {
      y = rect.top - height - gap;
    }
    element.style.left = `${Math.round(Math.max(6, Math.min(x, window.innerWidth - width - 6)))}px`;
    element.style.top = `${Math.round(Math.max(6, y))}px`;
    return () => {
      if (element.isConnected) element.hidePopover();
    };
  }, [shown]);

  if (!shown?.text) return null;
  return (
    <div ref={ref} popover="manual" className={styles.tip} aria-hidden="true">
      {shown.text}
      {shown.keys && <Keys combo={shown.keys} />}
    </div>
  );
}
