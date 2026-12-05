import { useEffect, useState } from 'react';
import { api, type DesktopApp, type DesktopFolder } from '../api.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';

/**
 * The desktop app's own settings (#163), in its window only: whether it starts with the computer, and how to stop it.
 * Closing the window only hides it, so «Spegni Job Radar» is here as well as in the menu of the app's icon, which
 * Windows tucks away and GNOME shows only with an extension. The page asks the app through the server (desktop.ts);
 * what the app did comes back with Stato's data
 */
export function DesktopAppSettings(props: { desktop: DesktopApp }) {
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
          avanzate (accesso dal telefono, più persone in casa): aprilo con un editor di testo come il Blocco note,
          spiega ogni riga.
        </small>
        <OpenFolder folder="data" />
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
