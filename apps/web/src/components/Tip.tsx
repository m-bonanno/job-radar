import { useId, type ReactNode } from 'react';

/**
 * A readable tooltip instead of the browser's grey `title` box: shown on hover, on keyboard focus
 * and on tap (the wrapper is focusable), and read by screen readers through aria-describedby.
 */
export function Tip(props: { text: ReactNode; title?: string; children: ReactNode; className?: string; align?: 'start' | 'end' }) {
  const { text, title, children, className, align = 'start' } = props;
  const id = useId();
  return (
    <span className={`tip ${className ?? ''}`} tabIndex={0} aria-describedby={id}>
      {children}
      <span role="tooltip" id={id} className={`tip-bubble ${align === 'end' ? 'end' : ''}`}>
        {title && <strong>{title}</strong>}
        {text}
      </span>
    </span>
  );
}
