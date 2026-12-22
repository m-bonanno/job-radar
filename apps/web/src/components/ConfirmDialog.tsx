import { useId, useLayoutEffect, useRef } from 'react';
import { Button } from '@viraui/react';
import { focusPage } from '../lib/reveal.ts';

/**
 * A question that needs an answer before going on, in a dialog of the page: the browser's own (window.confirm) is
 * headed by the address and offers only «OK». The safe choice has the focus; Esc is the same as `cancel`. The yes
 * reads «Sì, …» like the questions asked in the page; it is red only when it loses something (`tone`, 'danger' unless
 * said: unsaved edits, stopping Job Radar), else the page's strong button.
 */
export function ConfirmDialog(props: {
  title: string;
  text?: string;
  confirm: string;
  cancel: string;
  tone?: 'danger' | 'primary';
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { tone = 'danger' } = props;
  const box = useRef<HTMLDialogElement>(null);
  const stay = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  // A layout effect: closed while still in the page. The focus goes back where it was (the browser would do it only
  // for a dialog closed before it is taken away), or to the page when what asked is gone (an entry of a menu)
  useLayoutEffect(() => {
    const d = box.current;
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (d && !d.open) d.showModal();
    // showModal focuses the first button: the safe one takes it
    stay.current?.focus();
    return () => {
      d?.close();
      if (!back?.isConnected) focusPage();
      else if (!back.matches(':disabled')) back.focus();
    };
  }, []);
  return (
    <dialog ref={box} className="confirm-dialog" aria-labelledby={titleId} onCancel={(e) => {
      e.preventDefault();
      props.onCancel();
    }}>
      <h2 id={titleId}>{props.title}</h2>
      {props.text && <p>{props.text}</p>}
      <div className="add-row">
        <Button variant={tone === 'danger' ? 'destructive' : 'primary'} onClick={props.onConfirm}>{props.confirm}</Button>
        <Button variant="secondary" ref={stay} onClick={props.onCancel}>{props.cancel}</Button>
      </div>
    </dialog>
  );
}
