import { useRef } from 'react';
import { Button, Dialog, Stack } from '@viraui/react';
import { focusPage } from '../lib/reveal.ts';

/**
 * A question that needs an answer before going on, in a sheet from the bottom: the browser's own (window.confirm) is
 * headed by the address and offers only «OK». The safe choice has the focus; Esc is the same as `cancel`. The yes
 * reads «Sì, …» like the questions asked in the page; it is red only when it loses something (`tone`, 'danger' unless
 * said: unsaved edits, stopping Job Radar), else the page's strong button.
 */
export function ConfirmDialog({ open, title, text, confirm, cancel, tone = 'danger', onConfirm, onCancel }: {
  open: boolean;
  title: string;
  text: string;
  confirm: string;
  cancel: string;
  tone?: 'danger' | 'primary';
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const safe = useRef<HTMLButtonElement>(null);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onCancel()} onOpenChangeComplete={(o) => {
      // Once open, not with autoFocus: the sheet would no longer know what to give the focus back to
      if (o) safe.current?.focus();
      // What asked is gone (an entry of a menu): to the page
      else if (document.activeElement === document.body) focusPage();
    }}>
      <Dialog.Sheet title={title} description={text} maxContentWidth="480px" fitContent>
        <Stack direction="row" wrap columnGap="s" rowGap="s" hPadding="m" vPadding={['s', 'm']}>
          <Button variant={tone === 'danger' ? 'destructive' : 'primary'} onClick={onConfirm}>{confirm}</Button>
          <Dialog.Close render={<Button ref={safe} variant="secondary">{cancel}</Button>} />
        </Stack>
      </Dialog.Sheet>
    </Dialog>
  );
}
