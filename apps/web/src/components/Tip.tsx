import { useId, type ReactNode } from 'react';

/**
 * A readable tooltip instead of the browser's grey `title` box: shown on hover, on keyboard focus
 * and on tap (the wrapper is focusable), and read by screen readers through aria-describedby.
 */
export function Tip(props: {
  text: ReactNode; title?: string; children: ReactNode; className?: string; align?: 'start' | 'end';
  /** false inside a job card: a long list would need hundreds of Tab presses (still opens on tap and hover) */
  tabbable?: boolean;
}) {
  const { text, title, children, className, align = 'start', tabbable = true } = props;
  const id = useId();
  return (
    <span className={`tip ${className ?? ''}`} tabIndex={tabbable ? 0 : -1} aria-describedby={id}>
      {children}
      <span role="tooltip" id={id} className={`tip-bubble ${align === 'end' ? 'end' : ''}`}>
        {title && <strong>{title}</strong>}
        {text}
      </span>
    </span>
  );
}
