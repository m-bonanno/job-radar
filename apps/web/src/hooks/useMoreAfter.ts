import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * A row of tabs that scrolls sideways on a narrow phone (the lists of Annunci, Profilo's tabs): `more` while part of
 * the row is hidden at its end, so the row's end fades there (.tabs.more). Measured on scroll, on resize and after
 * every render (counts change the tabs' width)
 */
export function useMoreAfter<T extends HTMLElement>() {
  const row = useRef<T>(null);
  const [more, setMore] = useState(false);
  const measure = useCallback(() => {
    const el = row.current;
    if (el) setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
  }, []);
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    el.addEventListener('scroll', measure, { passive: true });
    const resized = new ResizeObserver(measure);
    resized.observe(el);
    return () => {
      el.removeEventListener('scroll', measure);
      resized.disconnect();
    };
  }, [measure]);
  useEffect(measure);
  return { row, more };
}
