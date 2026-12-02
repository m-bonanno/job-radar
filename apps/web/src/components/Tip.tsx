import { useEffect, useId, useState, type ReactNode } from 'react';

/**
 * A readable tooltip instead of the browser's grey `title` box: shown on hover, on keyboard focus
 * and on tap (the wrapper is focusable), and read by screen readers through aria-describedby.
 * Escape hides it until the pointer or the focus leaves (WCAG 1.4.13); on a phone it sits at the bottom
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
    if (!shown) {
      setDismissed(false);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDismissed(true);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [shown]);
  return (
    <span className={`tip ${className ?? ''}`} tabIndex={tabbable ? 0 : -1} aria-describedby={id}
      data-dismissed={dismissed || undefined}
      onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}>
      {children}
      {/* Read once, as the description: not a second time as text */}
      <span role="tooltip" id={id} aria-hidden="true" className={`tip-bubble ${align === 'end' ? 'end' : ''}`}>
        {title && <strong>{title}</strong>}
        {text}
      </span>
    </span>
  );
}
