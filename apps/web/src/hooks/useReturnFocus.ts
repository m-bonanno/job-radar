import { useEffect, useRef } from 'react';
import { focusLost } from '../lib/a11y.ts';

/**
 * For a control that swaps itself for a small form or a confirmation (and back): when `open` turns false
 * again, the keyboard focus goes back to the control (the returned ref) instead of being lost with the
 * form's buttons. Only when the focus was lost: a user who moved on elsewhere meanwhile stays there.
 */
export function useReturnFocus<T extends HTMLElement = HTMLButtonElement>(open: boolean) {
  const ref = useRef<T>(null);
  const was = useRef(open);
  useEffect(() => {
    if (was.current && !open && focusLost(document.activeElement, document.body)) ref.current?.focus();
    was.current = open;
  }, [open]);
  return ref;
}
