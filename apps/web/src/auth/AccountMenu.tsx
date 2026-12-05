import { useState } from 'react';
import { api, type Person } from '../api.ts';
import { Popover } from '../components/Popover.tsx';
import { StatusText } from '../components/Status.tsx';
import { ThemeField } from '../components/ThemeField.tsx';
import { useAction } from '../hooks/useAction.ts';
import { typedPin } from '../lib/auth.ts';

const PIN_FIELD = { type: 'password', inputMode: 'numeric', autoComplete: 'off', maxLength: 8 } as const;

/** In the header (AUTH_MODE=household): who is signed in, «Il tuo PIN», the theme and «Esci» */
export function AccountMenu({ person, onPerson, onSignOut }: {
  person: Person;
  onPerson: (p: Person) => void;
  onSignOut: () => void;
}) {
  const [current, setCurrent] = useState('');
  const [pin, setPin] = useState('');
  const save = useAction();
  return (
    <Popover className="account" button={person.name} buttonLabel={`${person.name}: PIN, tema ed esci`}>
      <form className="stack" onSubmit={(e) => {
        e.preventDefault();
        void save.run(async () => {
          const next = typedPin(pin);
          if (next !== null && typeof next !== 'string') throw new Error(next.error);
          const updated = await api.setPin({ current: person.hasPin ? current : undefined, pin: next });
          onPerson(updated);
          setCurrent('');
          setPin('');
          return next ? 'PIN salvato: sugli altri dispositivi serve entrare di nuovo.' : 'PIN tolto.';
        });
      }}>
        <strong>Il tuo PIN</strong>
        {person.hasPin && (
          <label className="field">
            <span>PIN attuale</span>
            <input {...PIN_FIELD} value={current} onChange={(e) => setCurrent(e.target.value)} required />
          </label>
        )}
        <label className="field">
          <span>{person.hasPin ? 'Nuovo PIN (vuoto: nessun PIN)' : 'Nuovo PIN'}</span>
          <input {...PIN_FIELD} value={pin} onChange={(e) => setPin(e.target.value)} required={!person.hasPin} />
          <small className="hint">
            Da 4 a 8 cifre.{person.role === 'admin' ? ' Chi amministra ne ha bisogno per entrare dal telefono.' : ''}
          </small>
        </label>
        <button type="submit" className="btn" disabled={save.busy}>Salva il PIN</button>
        <StatusText msg={save.msg} />
      </form>
      <ThemeField />
      <button type="button" className="btn ghost" onClick={onSignOut}>Esci</button>
    </Popover>
  );
}
