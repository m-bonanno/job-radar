import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button, Textfield } from '@viraui/react';
import { api, type AuthState, type Person, type PersonToPick } from '../api.ts';
import { afterPick, firstStep, PIN_FIELD, typedPin, type SignInStep } from '../lib/auth.ts';
import { Initial } from '../components/Initial.tsx';
import { WindowControls } from '../components/WindowControls.tsx';

const ERROR_ID = 'sign-in-error';

/**
 * «Chi sei?» (AUTH_MODE=household): the first person on this computer; on another device the household's password
 * first; then the names, and the PIN of whoever has one. The household's password stays only while this screen is
 * open, to send it with the name.
 */
export function SignIn({ state, onSignedIn }: { state: AuthState; onSignedIn: (s: AuthState) => void }) {
  const [step, setStep] = useState<SignInStep>(() => firstStep(state));
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  // A wrong PIN or password: the field gets the focus back with what was typed selected, to type again at once (#166),
  // and its error, under it, is read with it
  const pinField = useRef<HTMLInputElement>(null);
  const passwordField = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const field = !error ? null : step.kind === 'pin' ? pinField.current : step.kind === 'door' ? passwordField.current : null;
    field?.focus();
    field?.select();
  }, [error, step.kind]);
  const invalid = { 'aria-invalid': error ? true : undefined, 'aria-describedby': error ? ERROR_ID : undefined } as const;
  const errorText = error && <p className="status-text bad" role="alert" id={ERROR_ID}>{error}</p>;

  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const submit = (fn: () => Promise<void>) => (e: FormEvent) => {
    e.preventDefault();
    void run(fn);
  };
  const signInAs = async (person: Person, withPin?: string) => {
    onSignedIn(await api.signIn({ userId: person.id, pin: withPin, password: state.door ? password : undefined }));
  };
  const pick = (person: Person, people: PersonToPick[]) => {
    setPin('');
    const next = afterPick(person, people);
    if (next === 'sign-in') void run(() => signInAs(person));
    else setStep(next);
  };

  return (
    <main className="sign-in">
      {/* The desktop app's window has no title bar but the page's (shell.css) */}
      <div className="window-bar" data-tauri-drag-region="deep"><WindowControls /></div>
      <div className="sign-in-card">
        <div className="brand">
          <img className="logo" src="/icon.svg" alt="" />
          <h1>Job Radar</h1>
        </div>

        {step.kind === 'first' && (
          <form className="stack" onSubmit={submit(async () => {
            const p = typedPin(pin);
            if (p !== null && typeof p !== 'string') throw new Error(p.error);
            onSignedIn(await api.firstUser({ name, pin: p ?? undefined }));
          })}>
            <h2>Prima volta qui</h2>
            <p className="hint">
              Crea la prima persona: è chi gestisce Job Radar (Impostazioni, Stato e chi può entrare). I profili che ci
              sono già diventano suoi; poi potrai aggiungere le altre persone di casa.
            </p>
            <label className="field">
              <span>Il tuo nome</span>
              <Textfield value={name} onValueChange={setName} autoComplete="given-name" required autoFocus />
            </label>
            <label className="field">
              <span>PIN (facoltativo)</span>
              <Textfield {...PIN_FIELD} value={pin} onValueChange={setPin} />
              <small className="hint">
                Da 4 a 8 cifre: senza PIN chiunque usi questo computer può entrare come te. Per entrare dal telefono serve.
              </small>
            </label>
            <Button type="submit" variant="primary" disabled={busy}>Inizia</Button>
          </form>
        )}

        {step.kind === 'wait-first' && (
          <div className="stack">
            <p className="hint">
              Nessuno può ancora entrare: apri Job Radar sul computer dove è installato e crea la prima persona.
            </p>
            {/* Once that is done, this device goes on without reloading the page */}
            <Button variant="secondary" disabled={busy} onClick={() => void run(async () => {
              const now = await api.auth();
              const next = firstStep(now);
              if (next.kind === 'wait-first') throw new Error('Ancora nessuno: crea prima la persona sul computer di Job Radar.');
              onSignedIn(now);
              setStep(next);
            })}>
              Riprova
            </Button>
          </div>
        )}

        {step.kind === 'door' && (
          <form className="stack" onSubmit={submit(async () => {
            const people = await api.people(password);
            setStep({ kind: 'people', people });
          })}>
            <h2>Password di casa</h2>
            <p className="hint">
              La password scelta da chi gestisce Job Radar. Serve solo per entrare: poi questo dispositivo resta
              collegato.
            </p>
            <label className="field">
              <span>Password</span>
              <Textfield ref={passwordField} type="password" value={password} onValueChange={setPassword}
                autoComplete="current-password" required autoFocus {...invalid} />
            </label>
            {errorText}
            <Button type="submit" variant="primary" disabled={busy}>Avanti</Button>
          </form>
        )}

        {step.kind === 'people' && (
          <div className="stack">
            <h2>Chi sei?</h2>
            <ul className="people-pick">
              {step.people.map((p) => (
                <li key={p.id}>
                  <Button variant="secondary" className="person" addon={<Initial name={p.name} photo={p.photo} />} disabled={busy}
                    onClick={() => pick(p, step.people)}>{p.name}</Button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {step.kind === 'pin' && (
          <form className="stack" onSubmit={submit(() => signInAs(step.person, pin))}>
            <h2>{step.person.name}</h2>
            <label className="field">
              <span>PIN</span>
              <Textfield {...PIN_FIELD} ref={pinField} value={pin} onValueChange={setPin} required autoFocus {...invalid} />
            </label>
            {errorText}
            <div className="add-row">
              <Button type="submit" variant="primary" disabled={busy}>Entra</Button>
              <Button variant="flat" onClick={() => setStep({ kind: 'people', people: step.people })}>
                Non sono io
              </Button>
            </div>
            <small className="hint">PIN dimenticato? Chi gestisce Job Radar può toglierlo da Impostazioni → Persone.</small>
          </form>
        )}

        {/* Under its field for the password and the PIN; at the bottom for the other steps */}
        {step.kind !== 'door' && step.kind !== 'pin' && errorText}
      </div>
    </main>
  );
}
