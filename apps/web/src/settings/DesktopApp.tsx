import { useEffect, useId, useState } from 'react';
import { Button, Stack, Textfield, Title } from '@viraui/react';
import { UI_PASSWORD_MIN } from '../../../../shared/rules.ts';
import { api, type DesktopApp, type DesktopFolder } from '../api.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { PageLink } from '../components/PageLink.tsx';
import { Hint, Row, Section } from '../components/Section.tsx';
import { StatusText } from '../components/Status.tsx';
import { Toggle } from '../components/Toggle.tsx';
import { useAction } from '../hooks/useAction.ts';
import { backIn } from '../lib/auth.ts';
import { desktopOf } from '../lib/desktopWindow.ts';
import { useDirty } from '../lib/dirty.ts';
import type { Go } from '../lib/sections.ts';
import { CLOSE_PHONE } from '../lib/settingsPage.ts';
import { FORM_WIDTH } from './SecretField.tsx';

/**
 * The desktop app's own settings (#163), in its window only: whether it starts with the computer, and how to stop it.
 * Closing the window only hides it, so «Spegni Job Radar» is here as well as in the menu of the app's icon, which
 * Windows tucks away and GNOME shows only with an extension. The page asks the app through the server (desktop.ts);
 * what the app did comes back with Stato's data
 */
export function DesktopAppSettings(props: { desktop: DesktopApp; go?: Go }) {
  const known = props.desktop.startsWithComputer;
  // Ticked at once; the app's answer follows
  const [on, setOn] = useState(known);
  useEffect(() => setOn(known), [known]);
  const autostart = useAction(4000);
  const quit = useAction();
  const [asking, setAsking] = useState(false);
  return (
    <Section id="app" title="App sul computer" hint={<>
      Chiudere la finestra non spegne Job Radar: resta acceso, cerca annunci e manda gli avvisi. Per riaprire la
      finestra, apri Job Radar come ogni programma.
    </>}>
      <Stack rowGap="s">
        <Toggle label="Avvia con il computer" checked={on === true} disabled={on === null || autostart.busy}
          description="Parte da solo quando accendi il computer, senza aprire la finestra: così cerca annunci anche se non lo apri."
          onCheckedChange={(want) => {
            setOn(want);
            void autostart.run(async () => {
              try {
                await api.desktopAutostart(want);
              } catch (err) {
                setOn(known);
                throw err;
              }
              return want ? 'Job Radar partirà con il computer.' : 'Job Radar non partirà più con il computer.';
            });
          }} />
        <StatusText msg={autostart.msg} />
      </Stack>
      <Stack rowGap="m">
        <Title size="6" render={<h3 />}>Cartella dei dati</Title>
        <Hint>
          Qui ci sono i CV, i profili, gli annunci con le loro copie di sicurezza e il file .env delle impostazioni
          avanzate (un&apos;altra porta, il controllo degli aggiornamenti): aprilo con un editor di testo come il Blocco
          note, spiega ogni riga.
        </Hint>
        <OpenFolder folder="data" />
        {/* The copies are looked after in Stato, with how to go back to one (#248) */}
        <Hint>
          Le copie di sicurezza sono in Stato
          {props.go ? (
            <>: <PageLink tab="status" section="copie" go={props.go}>Apri le copie di sicurezza</PageLink>.</>
          ) : '.'}
        </Hint>
      </Stack>
      <Stack rowGap="s">
        <Row><Button variant="secondary" disabled={quit.busy} onClick={() => setAsking(true)}>Spegni Job Radar</Button></Row>
        <Hint>Come «Esci» nel menu della sua icona.</Hint>
        <StatusText msg={quit.msg} />
      </Stack>
      <ConfirmDialog
        open={asking}
        title="Spegnere Job Radar?"
        text="Finché non lo riapri non cerca annunci e non manda avvisi. La finestra si chiude."
        confirm="Spegni" cancel="Annulla"
        onCancel={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false);
          void quit.run(async () => {
            await api.quitDesktop();
            return 'Job Radar si sta spegnendo…';
          });
        }} />
    </Section>
  );
}

/**
 * «Dal telefono» in the desktop app (#163): Job Radar opens to the devices of the home network with a password chosen
 * here, which the phone asks the first time, or closes again. The app writes it in its .env and starts again for a
 * moment; the page comes back by itself, with the addresses to open on the phone
 */
export function PhoneAccess(props: { desktop: DesktopApp }) {
  const { phone, phonePassword } = props.desktop;
  const [password, setPassword] = useState('');
  const [shown, setShown] = useState(false);
  // Closing it is asked first: the phone can't come in again until it is opened here (#248)
  const [closing, setClosing] = useState(false);
  // Its good result says it is starting again: gone once it has
  const change = useAction(10_000);
  // Windows' firewall asks about the app's Node by Node's own name, and a «no» leaves the phone out without a word
  const firewall = typeof document !== 'undefined' && desktopOf(document.documentElement) === 'windows';
  useDirty(useId(), password !== '');
  const send = (on: boolean, chosen?: string) => void change.run(async () => {
    await api.desktopPhone(on, chosen);
    setPassword('');
    return 'Job Radar si sta riavviando: la pagina torna da sola tra qualche secondo.';
  });
  const long = password.length >= UI_PASSWORD_MIN;
  return (
    <Stack rowGap="m" maxWidth={FORM_WIDTH}>
      <Textfield label={phone ? 'Nuova password per il telefono' : 'Password per il telefono'} type={shown ? 'text' : 'password'}
        value={password} maxLength={200} autoComplete="new-password" spellCheck={false} onValueChange={setPassword} fullWidth
        description={`Almeno ${UI_PASSWORD_MIN} caratteri: il telefono la chiede la prima volta (il nome utente non conta).${
          !phone && phonePassword ? " Lasciala vuota per tenere quella scelta l'altra volta." : ''}`}
        endAddon={(
          <Button type="button" size="s" variant="flat" aria-pressed={shown} onClick={() => setShown((s) => !s)}>{shown ? 'Nascondi' : 'Mostra'}</Button>
        )} />
      <Row>
        {phone ? (
          <>
            <Button variant="secondary" disabled={change.busy || !long} onClick={() => send(true, password)}>
              Cambia la password
            </Button>
            <Button variant="flat" disabled={change.busy} onClick={() => setClosing(true)}>
              Chiudi l&apos;accesso dal telefono
            </Button>
          </>
        ) : (
          <Button variant="primary" disabled={change.busy || (password ? !long : !phonePassword)}
            onClick={() => send(true, password || undefined)}>
            Apri al telefono
          </Button>
        )}
      </Row>
      <Hint>
        Job Radar si riavvia per qualche secondo.
        {firewall && !phone && <> Poi Windows chiede il permesso per «Node.js JavaScript Runtime», il motore di Job
          Radar: premi «Consenti».</>}
        {firewall && phone && <> Se il telefono non si collega, forse Windows lo blocca: cerca «Consenti app attraverso
          Windows Firewall» nel menu Start, premi «Modifica impostazioni» e spunta «job-radar-node.exe».</>}
      </Hint>
      <StatusText msg={change.msg} />
      <ConfirmDialog {...CLOSE_PHONE} open={closing}
        onCancel={() => setClosing(false)}
        onConfirm={() => {
          setClosing(false);
          send(false);
        }} />
    </Stack>
  );
}

/**
 * «Più persone in casa» in the desktop app (#163), in «Persone»: each person enters with their name and, if they choose,
 * a PIN, and sees only their own profiles; or everyone enters straight away again. The app writes it in its .env and
 * starts again; once Job Radar is back the new way the page loads again, and then asks «Chi sei?» or not
 */
export function HouseholdSwitch(props: { on: boolean }) {
  const change = useAction();
  const [asking, setAsking] = useState(false);
  // Asked and restarting: the buttons wait for the page to load again, or say it didn't come back
  const [waiting, setWaiting] = useState<'restarting' | 'stuck'>();
  const send = (on: boolean) => void change.run(async () => {
    await api.desktopHousehold(on);
    setWaiting('restarting');
    void backIn(on ? 'household' : 'none', api.auth, (ms) => new Promise((done) => setTimeout(done, ms)))
      .then((back) => (back ? window.location.reload() : setWaiting('stuck')));
    return 'Job Radar si sta riavviando: la pagina si ricarica da sola tra qualche secondo.';
  });
  const busy = change.busy || waiting === 'restarting';
  const msg = waiting === 'stuck' ? { ok: false, text: 'Job Radar non è tornato: chiudilo e riaprilo.' } : change.msg;
  if (!props.on) {
    return (
      <>
        <Hint>
          Se Job Radar cerca lavoro per più persone di casa, ognuna entra con il proprio nome e, se lo sceglie, un PIN,
          e vede solo i propri profili.
        </Hint>
        <Hint>
          Chi lo accende entra per primo, da questo computer: gestisce Job Radar, e i profili che ci sono già diventano
          suoi. Le altre persone si aggiungono poi qui.
        </Hint>
        <Stack rowGap="s">
          <Row><Button variant="secondary" disabled={busy} onClick={() => send(true)}>Accendi «Più persone in casa»</Button></Row>
          <Hint>Job Radar si riavvia per qualche secondo.</Hint>
          <StatusText msg={msg} />
        </Stack>
      </>
    );
  }
  return (
    <Stack rowGap="s">
      <Row><Button variant="secondary" disabled={busy} onClick={() => setAsking(true)}>Torna a una persona sola</Button></Row>
      <Hint>Si entra di nuovo senza nome né PIN. Le persone restano qui, per la prossima volta.</Hint>
      <StatusText msg={msg} />
      <ConfirmDialog
        open={asking}
        title="Tornare a una persona sola?"
        text="Chi apre Job Radar, anche dal telefono con la password, vedrà tutti i profili, gli annunci e le Impostazioni. Job Radar si riavvia per qualche secondo."
        confirm="Torna a una persona sola" cancel="Annulla"
        onCancel={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false);
          send(false);
        }} />
    </Stack>
  );
}

const FOLDER_LABEL: Record<DesktopFolder, string> = {
  data: 'Apri la cartella dei dati',
  backups: 'Apri la cartella delle copie',
};

/** A folder of the app's shown in the computer's file manager (the app does it; only in its window) */
export function OpenFolder(props: { folder: DesktopFolder }) {
  const open = useAction(4000);
  return (
    <Row columnGap="m">
      <Button variant="secondary" disabled={open.busy}
        onClick={() => void open.run(async () => {
          await api.openDesktopFolder(props.folder);
        })}>
        {FOLDER_LABEL[props.folder]}
      </Button>
      <StatusText msg={open.msg} />
    </Row>
  );
}
