import { useState } from 'react';
import { Button, ButtonLink, Textfield } from '@viraui/react';
import { api, type Person } from '../api.ts';
import { Initial } from '../components/Initial.tsx';
import { Popover } from '../components/Popover.tsx';
import { StatusText } from '../components/Status.tsx';
import { ThemeField } from '../components/ThemeField.tsx';
import { useAction } from '../hooks/useAction.ts';
import { PIN_FIELD, typedPin } from '../lib/auth.ts';
import { inPage } from '../components/SectionNav.tsx';
import { hashOf, TAB_LABEL } from '../lib/nav.ts';

interface Props {
  person: Person;
  /** On the computer where Job Radar runs (AuthState.thisComputer): only there can whoever manages it remove their PIN */
  thisComputer: boolean;
  onPerson: (p: Person) => void;
  onSignOut: () => void;
  /** «Nuovo profilo» (for someone else), where the header has no menu of the profiles (ProfileMenu) */
  onNewProfile?: () => void;
  /** Impostazioni, for whoever manages Job Radar: here where the header has no room for the gear (viraui-theme.css) */
  onManage?: () => void;
}

/**
 * In the header (AUTH_MODE=household): who is signed in, by initial (a phone has no room for the name, and the person
 * beside it is whose postings these are: ProfileMenu), with the PIN, the theme and «Esci» behind it (AccountPanel)
 */
export function AccountMenu(props: Props) {
  const { name } = props.person;
  return (
    <Popover className="account" title={name} trigger={(
      <Button variant="flat" className="who" aria-label={`${name}: PIN, tema ed esci`} addon={<Initial name={name} />}>
        <span className="who-name">{name}</span>
      </Button>
    )}>
      {(close) => (
        <AccountPanel {...props} onNewProfile={props.onNewProfile && (() => {
          close();
          props.onNewProfile!();
        })} onManage={props.onManage && (() => {
          close();
          props.onManage!();
        })} />
      )}
    </Popover>
  );
}

/**
 * The menu's panel. The PIN (#248): «Cambia il PIN» (or «Metti un PIN») folded, where an empty field never removes
 * it, and «Togli il PIN» on its own, asked first with what it changes. Whoever manages Job Radar needs the PIN on
 * any other device (the server refuses to remove it from there): there, a line says where it can be removed instead
 */
export function AccountPanel({ person, thisComputer, onPerson, onSignOut, onNewProfile, onManage }: Props) {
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
      {onManage && (
        <ButtonLink variant="flat" className="when-narrow" href={hashOf('settings')} onClick={(e) => {
          if (!inPage(e)) return;
          e.preventDefault();
          onManage();
        }}>{TAB_LABEL.settings}</ButtonLink>
      )}
      <details className="more-options">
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
          <Button type="submit" variant="secondary" disabled={save.busy}>Salva il PIN</Button>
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
            <Button type="submit" variant="destructive" disabled={save.busy}>Sì, togli il PIN</Button>
            <Button variant="flat" onClick={() => setRemoving(false)}>Annulla</Button>
          </div>
        </form>
      ) : (
        <Button variant="flat" onClick={() => setRemoving(true)}>Togli il PIN</Button>
      ))}
      <StatusText msg={save.msg} />
      <details className="more-options">
        <summary>Aspetto</summary>
        <ThemeField />
      </details>
      {onNewProfile && <Button variant="flat" onClick={onNewProfile}>Nuovo profilo</Button>}
      <Button variant="flat" onClick={onSignOut}>Esci</Button>
    </>
  );
}
