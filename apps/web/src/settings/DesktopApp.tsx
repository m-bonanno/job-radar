import { useEffect, useId, useState } from 'react';
import { UI_PASSWORD_MIN } from '../../../../shared/rules.ts';
import { api, type DesktopApp, type DesktopFolder } from '../api.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { backIn } from '../lib/auth.ts';
import type { Go } from '../lib/sections.ts';
import { CLOSE_PHONE } from '../lib/settingsPage.ts';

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
    <div className="section" id="app">
      <h2>App sul computer</h2>
      <p className="hint">
        Chiudere la finestra non spegne Job Radar: resta acceso, cerca annunci e manda gli avvisi. Per riaprire la
        finestra, apri Job Radar come ogni programma.
      </p>
      <div className="field">
        <label className="check">
          <input type="checkbox" checked={on === true} disabled={on === null || autostart.busy}
            onChange={(e) => {
              const want = e.target.checked;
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
          Avvia con il computer
        </label>
        <small className="hint">
          Parte da solo quando accendi il computer, senza aprire la finestra: così cerca annunci anche se non lo apri.
        </small>
        <StatusText msg={autostart.msg} />
      </div>
      <div className="field">
        <span>Cartella dei dati</span>
        <small className="hint">
          Qui ci sono i CV, i profili, gli annunci con le loro copie di sicurezza e il file .env delle impostazioni
          avanzate (un'altra porta, il controllo degli aggiornamenti): aprilo con un editor di testo come il Blocco
          note, spiega ogni riga.
        </small>
        <OpenFolder folder="data" />
        {/* The copies are looked after in Stato, with how to go back to one (#248) */}
        <small className="hint">
          Le copie di sicurezza sono in Stato
          {props.go ? (
            <>: <button type="button" className="link" onClick={() => props.go!('status', 'copie')}>Apri le copie di sicurezza</button>.</>
          ) : '.'}
        </small>
      </div>
      <div className="field">
        <div>
          <button type="button" className="btn" disabled={quit.busy} onClick={() => setAsking(true)}>
            Spegni Job Radar
          </button>
        </div>
        <small className="hint">Come «Esci» nel menu della sua icona.</small>
        <StatusText msg={quit.msg} />
      </div>
      {asking && (
        <ConfirmDialog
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
      )}
    </div>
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
  const change = useAction();
  const fieldId = useId();
  const send = (on: boolean, chosen?: string) => void change.run(async () => {
    await api.desktopPhone(on, chosen);
    setPassword('');
    return 'Job Radar si sta riavviando: la pagina torna da sola tra qualche secondo.';
  });
  const long = password.length >= UI_PASSWORD_MIN;
  return (
    <div className="stack">
      <div className="field">
        <label htmlFor={fieldId}>{phone ? 'Nuova password per il telefono' : 'Password per il telefono'}</label>
        <span className="add-row">
          <input id={fieldId} type={shown ? 'text' : 'password'} value={password} maxLength={200} autoComplete="new-password"
            spellCheck={false} aria-describedby={`${fieldId}-hint`} onChange={(e) => setPassword(e.target.value)} />
          <button type="button" className="btn ghost" aria-pressed={shown} onClick={() => setShown((s) => !s)}>
            {shown ? 'Nascondi' : 'Mostra'}
          </button>
        </span>
        <small className="hint" id={`${fieldId}-hint`}>
          Almeno {UI_PASSWORD_MIN} caratteri: il telefono la chiede la prima volta (il nome utente non conta).
          {!phone && phonePassword && ' Lasciala vuota per tenere quella scelta l\'altra volta.'}
        </small>
      </div>
      <div className="add-row">
        {phone ? (
          <>
            <button type="button" className="btn" disabled={change.busy || !long} onClick={() => send(true, password)}>
              Cambia la password
            </button>
            <button type="button" className="btn ghost" disabled={change.busy} onClick={() => setClosing(true)}>
              Chiudi l'accesso dal telefono
            </button>
          </>
        ) : (
          <button type="button" className="btn primary" disabled={change.busy || (password ? !long : !phonePassword)}
            onClick={() => send(true, password || undefined)}>
            Apri al telefono
          </button>
        )}
      </div>
      <small className="hint">Job Radar si riavvia per qualche secondo.</small>
      <StatusText msg={change.msg} />
      {closing && (
        <ConfirmDialog {...CLOSE_PHONE}
          onCancel={() => setClosing(false)}
          onConfirm={() => {
            setClosing(false);
            send(false);
          }} />
      )}
    </div>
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
      <div className="stack">
        <p className="hint">
          Se Job Radar cerca lavoro per più persone di casa, ognuna entra con il proprio nome e, se lo sceglie, un PIN,
          e vede solo i propri profili.
        </p>
        <p className="hint">
          Chi lo accende entra per primo, da questo computer: gestisce Job Radar, e i profili che ci sono già diventano
          suoi. Le altre persone si aggiungono poi qui.
        </p>
        <div className="add-row">
          <button type="button" className="btn" disabled={busy} onClick={() => send(true)}>
            Accendi «Più persone in casa»
          </button>
        </div>
        <small className="hint">Job Radar si riavvia per qualche secondo.</small>
        <StatusText msg={msg} />
      </div>
    );
  }
  return (
    <div className="field">
      <div>
        <button type="button" className="btn ghost" disabled={busy} onClick={() => setAsking(true)}>
          Torna a una persona sola
        </button>
      </div>
      <small className="hint">Si entra di nuovo senza nome né PIN. Le persone restano qui, per la prossima volta.</small>
      <StatusText msg={msg} />
      {asking && (
        <ConfirmDialog
          title="Tornare a una persona sola?"
          text="Chi apre Job Radar, anche dal telefono con la password, vedrà tutti i profili, gli annunci e le Impostazioni. Job Radar si riavvia per qualche secondo."
          confirm="Torna a una persona sola" cancel="Annulla"
          onCancel={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            send(false);
          }} />
      )}
    </div>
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
    <div className="add-row">
      <button type="button" className="btn" disabled={open.busy}
        onClick={() => void open.run(async () => {
          await api.openDesktopFolder(props.folder);
        })}>
        {FOLDER_LABEL[props.folder]}
      </button>
      <StatusText msg={open.msg} />
    </div>
  );
}
