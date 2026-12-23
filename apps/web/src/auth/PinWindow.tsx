import { useState, type ReactNode } from 'react';
import { Button, Dialog, Stack, Text, Textfield, Title } from '@viraui/react';
import type { Person } from '../../../../shared/types.ts';
import { api } from '../api.ts';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
import { PIN_FIELD, typedPin } from '../lib/auth.ts';

interface Props {
  person: Person;
  /** On the computer where Job Radar runs (AuthState.thisComputer): only there can whoever manages it remove their PIN */
  thisComputer: boolean;
  onPerson: (p: Person) => void;
}

/** «PIN» of the account menu, in a window of its own. `onClosed`: gone from the page */
export function PinWindow({ open, onClose, onClosed, ...props }: Props & { open: boolean; onClose: () => void; onClosed: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} onOpenChangeComplete={(o) => !o && onClosed()}>
      <Dialog.Sheet title={props.person.hasPin ? 'Il tuo PIN' : 'Metti un PIN'} maxContentWidth="480px" fitContent>
        <Stack rowGap="m" hPadding="m" vPadding={['s', 'm']}>
          {/* ViraUI's own close button has an English name */}
          <PinForms {...props} close={<Dialog.Close render={<Button variant="flat">Chiudi</Button>} />} />
        </Stack>
      </Dialog.Sheet>
    </Dialog>
  );
}

/**
 * The PIN (#248): a new one, where an empty field never removes it, and «Togli il PIN» on its own, asked first with
 * what it changes. Whoever manages Job Radar needs the PIN on any other device (the server refuses to remove it from
 * there): there, a line says where it can be removed instead
 */
export function PinForms({ person, thisComputer, onPerson, close }: Props & { close?: ReactNode }) {
  const [current, setCurrent] = useState('');
  const [pin, setPin] = useState('');
  const [removing, setRemoving] = useState(false);
  const save = useAction();
  const back = useReturnFocus(removing);
  const admin = person.role === 'admin';
  const canRemove = person.hasPin && (!admin || thisComputer);
  // Sent with the PIN in use; the server answers whether it was right
  const setTo = (next: string | null) => save.run(async () => {
    const updated = await api.setPin({ current: person.hasPin ? current : undefined, pin: next });
    onPerson(updated);
    setCurrent('');
    setPin('');
    setRemoving(false);
    return next ? 'PIN salvato: sugli altri dispositivi serve entrare di nuovo.' : 'PIN tolto.';
  });
  const currentField = person.hasPin && (
    <Textfield {...PIN_FIELD} label="PIN attuale" value={current} onValueChange={setCurrent} required fullWidth autoFocus={removing} />
  );

  return (
    <>
      {removing ? (
        <Stack rowGap="m" render={<form onSubmit={(e) => {
          e.preventDefault();
          void setTo(null);
        }} />}>
          <Title size="6" render={<h3 />}>Togliere il PIN?</Title>
          <Text>
            {admin
              ? 'Senza PIN entri solo dal computer dove gira Job Radar, e chiunque lo usi può entrare come te.'
              : 'Senza PIN chiunque apra Job Radar può entrare come te.'}
          </Text>
          {currentField}
          <Stack direction="row" columnGap="s" rowGap="s" wrap>
            <Button type="submit" variant="destructive" disabled={save.busy}>Sì, togli il PIN</Button>
            <Button variant="flat" onClick={() => setRemoving(false)}>Annulla</Button>
          </Stack>
        </Stack>
      ) : (
        <Stack rowGap="m" render={<form onSubmit={(e) => {
          e.preventDefault();
          const next = typedPin(pin);
          // The field is required: an empty one is a PIN not typed yet, never a PIN removed
          if (next === null) void save.run(async () => { throw new Error('Scrivi il nuovo PIN: da 4 a 8 cifre.'); });
          else if (typeof next !== 'string') void save.run(async () => { throw new Error(next.error); });
          else void setTo(next);
        }} />}>
          {currentField}
          <Textfield {...PIN_FIELD} label="Nuovo PIN" value={pin} onValueChange={setPin} required fullWidth
            description={`Da 4 a 8 cifre.${admin ? ' Chi gestisce Job Radar ne ha bisogno per entrare dal telefono.' : ''}`} />
          <Stack direction="row" columnGap="s" rowGap="s" wrap>
            <Button ref={canRemove ? undefined : back} type="submit" variant="primary" disabled={save.busy}>Salva il PIN</Button>
            {canRemove && <Button ref={back} variant="flat" onClick={() => setRemoving(true)}>Togli il PIN</Button>}
          </Stack>
          {person.hasPin && !canRemove && <Text size="s" tone="muted">Il PIN si toglie solo dal computer dove gira Job Radar.</Text>}
        </Stack>
      )}
      {/* How it went, on the row of «Chiudi»: empty, it leaves no gap */}
      <Stack direction="row" vAlign="center" hAlign="space-between" columnGap="m">
        <StatusText msg={save.msg} />
        {close}
      </Stack>
    </>
  );
}
