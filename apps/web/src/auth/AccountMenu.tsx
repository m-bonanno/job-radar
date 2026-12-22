import { useState } from 'react';
import { Textfield } from '@viraui/react';
import { api, type Person } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { Popover } from '../components/Popover.tsx';
import { StatusText } from '../components/Status.tsx';
import { ThemeField } from '../components/ThemeField.tsx';
import { useAction } from '../hooks/useAction.ts';
import { PIN_FIELD, typedPin } from '../lib/auth.ts';

interface Props {
  person: Person;
  /** On the computer where Job Radar runs (AuthState.thisComputer): only there can whoever manages it remove their PIN */
  thisComputer: boolean;
  onPerson: (p: Person) => void;
  onSignOut: () => void;
}

/**
 * In the header (AUTH_MODE=household): who is signed in, behind a button that looks like a menu (a person, the name, a
 * chevron), with the PIN, the theme and «Esci» (AccountPanel)
 */
export function AccountMenu(props: Props) {
  const { name } = props.person;
  return (
    <Popover className="account" buttonLabel={`${name}: PIN, tema ed esci`} button={(
      <>
        <Icon d={ICON.user} />
        <span className="account-name">{name}</span>
        <Icon d={ICON.chevron} />
      </>
    )}>
      <AccountPanel {...props} />
    </Popover>
  );
}

/**
 * The menu's panel. The PIN (#248): «Cambia il PIN» (or «Metti un PIN») folded, where an empty field never removes
 * it, and «Togli il PIN» on its own, asked first with what it changes. Whoever manages Job Radar needs the PIN on
 * any other device (the server refuses to remove it from there): there, a line says where it can be removed instead
 */
export function AccountPanel({ person, thisComputer, onPerson, onSignOut }: Props) {
  const [current, setCurrent] = useState('');
  const [pin, setPin] = useState('');
  const [removing, setRemoving] = useState(false);
  const save = useAction();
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
    <label className="field">
      <span>PIN attuale</span>
      <Textfield {...PIN_FIELD} value={current} onValueChange={setCurrent} required />
    </label>
  );

  return (
    <>
      <details className="more-options account-pin">
        <summary>{person.hasPin ? 'Cambia il PIN' : 'Metti un PIN'}</summary>
        <form className="stack" onSubmit={(e) => {
          e.preventDefault();
          const next = typedPin(pin);
          // The field is required: an empty one is a PIN not typed yet, never a PIN removed
          if (next === null) void save.run(async () => { throw new Error('Scrivi il nuovo PIN: da 4 a 8 cifre.'); });
          else if (typeof next !== 'string') void save.run(async () => { throw new Error(next.error); });
          else void setTo(next);
        }}>
          {currentField}
          <label className="field">
            <span>Nuovo PIN</span>
            <Textfield {...PIN_FIELD} value={pin} onValueChange={setPin} required />
            <small className="hint">Da 4 a 8 cifre.{admin ? ' Chi gestisce Job Radar ne ha bisogno per entrare dal telefono.' : ''}</small>
          </label>
          <button type="submit" className="btn" disabled={save.busy}>Salva il PIN</button>
        </form>
      </details>
      {person.hasPin && !canRemove && (
        <p className="hint">Il PIN si toglie solo dal computer dove gira Job Radar.</p>
      )}
      {canRemove && (removing ? (
        <form className="stack" onSubmit={(e) => {
          e.preventDefault();
          void setTo(null);
        }}>
          <strong>Togliere il PIN?</strong>
          <p className="hint">
            {admin
              ? 'Senza PIN entri solo dal computer dove gira Job Radar, e chiunque lo usi può entrare come te.'
              : 'Senza PIN chiunque apra Job Radar può entrare come te.'}
          </p>
          {currentField}
          <div className="add-row">
            <button type="submit" className="btn danger" disabled={save.busy}>Sì, togli il PIN</button>
            <button type="button" className="btn ghost" onClick={() => setRemoving(false)}>Annulla</button>
          </div>
        </form>
      ) : (
        <button type="button" className="btn ghost" onClick={() => setRemoving(true)}>Togli il PIN</button>
      ))}
      <StatusText msg={save.msg} />
      <ThemeField />
      <button type="button" className="btn ghost" onClick={onSignOut}>Esci</button>
    </>
  );
}
