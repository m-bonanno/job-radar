import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Button, Elevator, Stack, Surface, Text, Textfield, Title } from '@viraui/react';
import { api, type AuthState, type Person, type PersonToPick } from '../api.ts';
import { afterPick, firstStep, PIN_FIELD, typedPin, type SignInStep } from '../lib/auth.ts';
import { Initial } from '../components/Initial.tsx';
import { Hint, Row, Words } from '../components/Section.tsx';
import { WindowControls } from '../components/WindowControls.tsx';

const StepTitle = ({ children }: { children: ReactNode }) => <Title size="5" lineHeight="s" render={<h2 />}>{children}</Title>;

/** What one step asks */
const Step = ({ title, hint, onSubmit, children }: { title: string; hint?: string; onSubmit: (e: FormEvent) => void; children: ReactNode }) => (
  <Stack rowGap="l" render={<form onSubmit={onSubmit} />}>
    <Stack rowGap="m"><StepTitle>{title}</StepTitle>{hint && <Hint>{hint}</Hint>}</Stack>
    {children}
  </Stack>
);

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
  const wrong = { invalid: Boolean(error), error: error && <span role="alert">{error}</span> };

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
    <Stack hAlign="safe center" vAlign="safe center" hPadding="m" vPadding="l" className="sign-in" render={<main />}>
      {/* The desktop app's window has no title bar but the page's (shell.css) */}
      <div className="window-bar" data-tauri-drag-region="deep"><WindowControls /></div>
      <Elevator resting={3}>
        <Surface border="all" color={1} radius="l" hPadding="l" vPadding="l" render={<Stack fullWidth maxWidth="400px" rowGap="l" />}>
          <Stack direction="row" vAlign="center" columnGap="s">
            <img className="logo" src="/icon.svg" alt="" />
            <Title size="6" render={<h1 />}>Job Radar</Title>
          </Stack>

          {step.kind === 'first' && (
            <Step title="Prima volta qui" hint={'Crea la prima persona: è chi gestisce Job Radar (Impostazioni, Stato e chi può entrare). I profili '
              + 'che ci sono già diventano suoi; poi potrai aggiungere le altre persone di casa.'} onSubmit={submit(async () => {
              const p = typedPin(pin);
              if (p !== null && typeof p !== 'string') throw new Error(p.error);
              onSignedIn(await api.firstUser({ name, pin: p ?? undefined }));
            })}>
              <Textfield label="Il tuo nome" value={name} onValueChange={setName} autoComplete="given-name" required autoFocus fullWidth />
              <Textfield {...PIN_FIELD} label="PIN (facoltativo)" value={pin} onValueChange={setPin} fullWidth
                description="Da 4 a 8 cifre: senza PIN chiunque usi questo computer può entrare come te. Per entrare dal telefono serve." />
              <Row><Button type="submit" variant="primary" disabled={busy}>Inizia</Button></Row>
            </Step>
          )}

          {step.kind === 'wait-first' && (
            <Stack rowGap="m">
              <Hint>Nessuno può ancora entrare: apri Job Radar sul computer dove è installato e crea la prima persona.</Hint>
              {/* Once that is done, this device goes on without reloading the page */}
              <Row>
                <Button variant="secondary" disabled={busy} onClick={() => void run(async () => {
                  const now = await api.auth();
                  const next = firstStep(now);
                  if (next.kind === 'wait-first') throw new Error('Ancora nessuno: crea prima la persona sul computer di Job Radar.');
                  onSignedIn(now);
                  setStep(next);
                })}>
                  Riprova
                </Button>
              </Row>
            </Stack>
          )}

          {step.kind === 'door' && (
            <Step title="Password di casa" hint="La password scelta da chi gestisce Job Radar. Serve solo per entrare: poi questo dispositivo resta collegato."
              onSubmit={submit(async () => {
              const people = await api.people(password);
              setStep({ kind: 'people', people });
            })}>
              <Textfield ref={passwordField} type="password" label="Password" value={password} onValueChange={setPassword}
                autoComplete="current-password" required autoFocus fullWidth {...wrong} />
              <Row><Button type="submit" variant="primary" disabled={busy}>Avanti</Button></Row>
            </Step>
          )}

          {step.kind === 'people' && (
            <Stack rowGap="m">
              <StepTitle>Chi sei?</StepTitle>
              <Stack rowGap="s" hPadding={[0, 0]} render={<ul />}>
                {step.people.map((p) => (
                  <Stack key={p.id} render={<li />}>
                    <Stack direction="row" vAlign="center" columnGap="s" hPadding="m" vPadding="s" fullWidth render={(
                      <Surface color={2} hoverColor={3} radius="m" render={<button type="button" disabled={busy} onClick={() => pick(p, step.people)} />} />
                    )}>
                      <Initial name={p.name} photo={p.photo} size="s" />
                      <Text weight="semibold" align="start">{p.name}</Text>
                    </Stack>
                  </Stack>
                ))}
              </Stack>
            </Stack>
          )}

          {step.kind === 'pin' && (
            <Step title={step.person.name} onSubmit={submit(() => signInAs(step.person, pin))}>
              <Textfield {...PIN_FIELD} ref={pinField} label="PIN" value={pin} onValueChange={setPin} required autoFocus fullWidth {...wrong} />
              <Row>
                <Button type="submit" variant="primary" disabled={busy}>Entra</Button>
                <Button variant="flat" onClick={() => {
                  setError(undefined);
                  setStep({ kind: 'people', people: step.people });
                }}>Non sono io</Button>
              </Row>
              <Hint>PIN dimenticato? Chi gestisce Job Radar può toglierlo da Impostazioni → Persone.</Hint>
            </Step>
          )}

          {/* Under its field for the password and the PIN; at the bottom for the other steps */}
          {step.kind !== 'door' && step.kind !== 'pin' && error && <Words color="var(--bad)" role="alert">{error}</Words>}
        </Surface>
      </Elevator>
    </Stack>
  );
}
