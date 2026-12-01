import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

/** A button that opens a small panel below it; closes on Escape or a click outside */
export function Popover(props: { button: ReactNode; buttonLabel?: string; children: ReactNode; className?: string }) {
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
    <div className={`popover ${props.className ?? ''}`} ref={root}>
      <button type="button" className="btn" aria-expanded={open} aria-controls={id} aria-label={props.buttonLabel}
        onClick={() => setOpen((o) => !o)}>
        {props.button}
      </button>
      {open && <div className="popover-panel" id={id}>{props.children}</div>}
    </div>
  );
}
