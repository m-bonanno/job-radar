import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Button, Stack, Text, Textfield } from '@viraui/react';
import type { SettingSource } from '../api.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { Group, Hint, Item, Row, Strong, Words } from '../components/Section.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
import { useDirty } from '../lib/dirty.ts';
import { capitalize } from '../lib/format.ts';
import { removeAsk, whereText, type Ending, type KeyNote, type RemoveAsk } from '../lib/settingsPage.ts';

interface SecretInput {
  /** Its name, when there are two of them: over its field, and in «Manca: …» */
  label?: string;
  placeholder: string;
  source: SettingSource;
  /** false for what isn't a secret (a chat's or channel's ID, Adzuna's App ID): typed in plain sight */
  secret?: boolean;
}

/** A field on a screen of the guide (profile/FirstSteps.tsx), whose «Avanti» saves what is typed there too */
export interface InGuide {
  /** Saves it: true when that went well, or nothing was typed; false keeps the guide on the screen, its message in view */
  flush: { current: (() => Promise<boolean>) | null };
  /** Something is typed and not saved yet: «Avanti» then, not «Salta per ora» */
  onPending: (pending: boolean) => void;
}

/** Fields and their explanations, no wider than reads well */
export const FORM_WIDTH = '32rem';

/**
 * A secret, or a pair of them like Adzuna's. Once set it takes one line: where it is set (never its value), «Cambia»
 * and «Togli», which asks first with what it costs (#248); under it how the key last worked (`note`). The explanation
 * and the inputs show only while it is missing or being changed.
 */
export function SecretField(props: {
  label: string;
  hint: ReactNode;
  inputs: SecretInput[];
  /** «salvata» (la chiave), «salvato» (il token), «salvate» (le chiavi): the words agree with it */
  ending?: Ending;
  /** What is set, when it can be named without its value (the channel's title) */
  value?: string;
  /** How it last worked, under its line: the bot's name */
  note?: KeyNote | null;
  /** Asked before it is removed from the app */
  remove: RemoveAsk;
  /**
   * One value per input. undefined: left as it is; '': removed from the app (the .env one is used again). The message
   * once saved, when it has more to say than «Salvata.»
   */
  onSave: (values: (string | undefined)[]) => Promise<string | void>;
  /** Other ways to fill it in, under the inputs (the channels found): `pick` saves those values */
  more?: (pick: (values: string[]) => void, busy: boolean) => ReactNode;
  guide?: InGuide;
}) {
  const { label, hint, inputs, ending = 'a', value, note, remove, onSave, more, guide } = props;
  const empty = () => inputs.map(() => '');
  const [values, setValues] = useState(empty);
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const save = useAction(6000);
  const id = useId();
  const set = inputs.every((i) => i.source);
  const missing = inputs.filter((i) => !i.source);
  const pair = inputs.length > 1;
  const inApp = inputs.some((i) => i.source === 'app' || i.source === 'both');
  // A key in the .env file behind every one saved here comes back once they go: the question says so
  const ask = removeAsk(remove, inputs.map((i) => i.source));
  const typed = values.some((v) => v.trim() !== '');
  useDirty(id, typed);
  // Saved or cancelled, the inputs give their place, and the focus, to the line
  const change = useReturnFocus(!set || open);
  const first = useRef<HTMLInputElement>(null);

  /** Resolves true once saved */
  const submit = (next: (string | undefined)[], done: string): Promise<boolean> => {
    let ok = false;
    return save.run(async () => {
      const said = await onSave(next);
      ok = true;
      setValues(empty());
      setOpen(false);
      return said || done;
    }).then(() => ok);
  };
  const saved = ending === 'e' ? 'Salvate.' : ending === 'o' ? 'Salvato.' : 'Salvata.';
  const store = () => submit(values.map((v) => v.trim() || undefined), saved);
  useEffect(() => {
    guide?.onPending(typed);
    return () => guide?.onPending(false);
  }, [typed]);
  useEffect(() => {
    if (!guide) return;
    guide.flush.current = () => (typed ? store() : Promise.resolve(true));
    return () => {
      guide.flush.current = null;
    };
  });

  const where = whereText(inputs.map((i) => i.source), ending);
  const line = () => (
    <Stack rowGap="s">
      <Item actions={(
        <>
          <Button size="s" variant="secondary" ref={change} aria-label={`Cambia: ${label}`} onClick={() => setOpen(true)}>Cambia</Button>
          {inApp && (
            <Button size="s" variant="secondary" aria-label={`Togli: ${label}`} disabled={save.busy} onClick={() => setAsking(true)}>Togli</Button>
          )}
        </>
      )}>
        <Text size="s" weight="semibold">{label}</Text>
        <Hint>{value ? <><Strong>{value}</Strong>, {where}</> : capitalize(where)}</Hint>
        {note && <Words color={note.tone === 'bad' ? 'var(--bad)' : 'var(--good)'}>{note.text}</Words>}
      </Item>
      <StatusText msg={save.msg} />
    </Stack>
  );

  const fields = inputs.map((input, i) => (
    <Textfield key={input.placeholder} ref={i === 0 ? first : undefined} label={pair ? input.label : label} description={pair ? undefined : hint}
      type={input.secret === false ? 'text' : 'password'} autoComplete="off" value={values[i]} autoFocus={open && i === 0}
      placeholder={input.source ? 'Sostituisci…' : input.placeholder} fullWidth
      onValueChange={(v) => setValues((vs) => vs.map((old, j) => (j === i ? v : old)))} />
  ));
  const form = () => (
    <Stack rowGap="m" maxWidth={FORM_WIDTH}>
      <form onSubmit={(e) => {
        e.preventDefault();
        void store();
      }}>
        <Stack rowGap="m">
          {pair ? (
            <Group label={label} description={hint}>
              {missing.length < inputs.length && missing.length > 0 && (
                <Words color="var(--bad)">Manca: {missing.map((i) => i.label).join(' e ')}</Words>
              )}
              {fields}
            </Group>
          ) : fields}
          <Row>
            <Button type="submit" variant="secondary" disabled={save.busy || !typed}>Salva</Button>
            {/* Changing a key: «Togli» is on its line; half a pair set in the app can still be taken away here */}
            {!open && inApp && <Button variant="flat" disabled={save.busy} onClick={() => setAsking(true)}>Togli</Button>}
            {open && (
              <Button variant="flat" disabled={save.busy} onClick={() => {
                setOpen(false);
                setValues(empty());
              }}>Annulla</Button>
            )}
          </Row>
        </Stack>
      </form>
      {more?.((picked) => void submit(picked, saved), save.busy)}
      <StatusText msg={save.msg} />
    </Stack>
  );
  return (
    <>
      {set && !open ? line() : form()}
      {/* It closes once done: by then what asked may be gone */}
      <ConfirmDialog {...ask} open={asking} cancel="Annulla" back={set && !open ? change : first} onCancel={() => setAsking(false)}
        onConfirm={() => void submit(inputs.map((i) => (i.source === 'app' || i.source === 'both' ? '' : undefined)), ask.done)
          .then(() => setAsking(false))} />
    </>
  );
}
