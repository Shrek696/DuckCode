import { useCallback, useLayoutEffect, useRef, useState } from 'react';

/**
 * Draws only the rows that can be seen. All rows have the same height, which
 * is what keeps lists with tens of thousands of entries smooth.
 */
export function useVirtualRows(count: number, rowHeight: number, overscan = 10) {
  const scroller = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState({ start: 0, end: Math.min(count, 60) });

  const measure = useCallback(() => {
    const element = scroller.current;
    if (!element) return;
    const first = Math.floor(element.scrollTop / rowHeight);
    const visible = Math.ceil(element.clientHeight / rowHeight);
    const start = Math.max(0, first - overscan);
    const end = Math.min(count, first + visible + overscan);
    setRange((previous) => (previous.start === start && previous.end === end ? previous : { start, end }));
  }, [count, rowHeight, overscan]);

  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    measure();
    element.addEventListener('scroll', measure, { passive: true });
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      element.removeEventListener('scroll', measure);
      observer.disconnect();
    };
  }, [measure]);

  /** Moves a row into view with as little scrolling as possible. */
  const reveal = useCallback(
    (index: number, center = false) => {
      const element = scroller.current;
      if (!element || index < 0) return;
      const top = index * rowHeight;
      const { scrollTop, clientHeight } = element;
      const padding = parseFloat(getComputedStyle(element).paddingTop) || 0;
      if (top + padding >= scrollTop && top + padding + rowHeight <= scrollTop + clientHeight) return;
      if (center) element.scrollTop = top - clientHeight / 2 + rowHeight / 2;
      else if (top + padding < scrollTop) element.scrollTop = top;
      else element.scrollTop = top + padding + rowHeight - clientHeight;
      measure();
    },
    [rowHeight, measure],
  );

  return {
    scroller,
    start: Math.min(range.start, count),
    end: Math.min(range.end, count),
    height: count * rowHeight,
    offset: Math.min(range.start, count) * rowHeight,
    reveal,
  };
}
