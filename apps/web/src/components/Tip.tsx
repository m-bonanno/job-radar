import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/**
 * A readable tooltip instead of the browser's grey `title` box: shown on hover, on keyboard focus
 * and on tap (the wrapper is focusable), and read by screen readers through aria-describedby.
 * Escape hides it, and only it, until the pointer or the focus leaves (WCAG 1.4.13); on a phone it sits at the bottom
 * of the screen, whole, wherever the word is.
 */
export function Tip(props: {
  text: ReactNode; title?: string; children: ReactNode; className?: string; align?: 'start' | 'end';
  /** false inside a job card: a long list would need hundreds of Tab presses (still opens on tap and hover) */
  tabbable?: boolean;
}) {
  const { text, title, children, className, align = 'start', tabbable = true } = props;
  const id = useId();
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const shown = hovered || focused;
  useEffect(() => {
    if (!shown) setDismissed(false);
    if (!shown || dismissed) return;
    // Before anything else hears it: the sheet the word is in closes at the next one
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setDismissed(true);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [shown, dismissed]);
  // What would go past the window, or past the open posting that scrolls, moves back in
  const bubble = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const b = bubble.current;
    if (!b || !shown) return;
    b.style.translate = '';
    const edge = b.closest('.reader')?.getBoundingClientRect().right ?? document.documentElement.clientWidth;
    b.style.translate = `${Math.min(0, edge - 8 - b.getBoundingClientRect().right)}px`;
  }, [shown]);
  return (
    <span className={`tip ${className ?? ''}`} tabIndex={tabbable ? 0 : -1} aria-describedby={id}
      data-dismissed={dismissed || undefined}
      onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}>
      {children}
      {/* Read once, as the description: not a second time as text */}
      <span role="tooltip" id={id} aria-hidden="true" ref={bubble} className={`tip-bubble ${align === 'end' ? 'end' : ''}`}>
        {title && <strong>{title}</strong>}
        {text}
      </span>
    </span>
  );
}
