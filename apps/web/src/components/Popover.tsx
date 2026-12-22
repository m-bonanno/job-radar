import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Button } from '@viraui/react';

/**
 * A button that opens a small panel below it; closes on Escape, a click outside, or the focus moving out (#166).
 * `children` may be a function given `close`, for a panel whose buttons lead elsewhere (the bell's rows)
 */
export function Popover(props: {
  button: ReactNode; buttonLabel?: string; buttonTitle?: string; children: ReactNode | ((close: () => void) => ReactNode); className?: string;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        root.current?.querySelector('button')?.focus();
      }
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className={`popover ${props.className ?? ''}`} ref={root}
      onBlur={(e) => {
        // Tab past the panel, or out of it: it closes. No next element (a click on the panel's empty space, the
        // window left) is not a move out: the click outside closes it
        if (open && e.relatedTarget && !root.current?.contains(e.relatedTarget as Node)) setOpen(false);
      }}>
      <Button variant="secondary" aria-expanded={open} aria-controls={id} aria-label={props.buttonLabel}
        title={props.buttonTitle} onClick={() => setOpen((o) => !o)}>
        {props.button}
      </Button>
      {open && (
        <div className="popover-panel" id={id}>
          {typeof props.children === 'function' ? props.children(() => setOpen(false)) : props.children}
        </div>
      )}
    </div>
  );
}
