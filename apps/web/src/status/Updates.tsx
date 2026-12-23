import { Button } from '@viraui/react';
import { api, type UpdateStatus } from '../api.ts';
import { CopyButton } from '../components/CopyButton.tsx';
import { DownloadBar } from '../components/DownloadBar.tsx';
import { Icon, ICON } from '../components/Icon.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { checkedText, type InstallView, updateView } from '../lib/updates.ts';

/** «Aggiorna ora» in the desktop app: the button, then how it goes (the `update` event), or why it didn't work */
function Install({ view, releases }: { view: InstallView; releases: string }) {
  const { busy, msg, run } = useAction();
  return (
    <>
      <p className="small">Per aggiornare basta un clic: Job Radar scarica la nuova versione, si riavvia e tiene i tuoi dati.</p>
      {view.button && (
        <Button variant="primary" disabled={busy} onClick={() => void run(async () => {
          await api.installUpdate();
        })}>Aggiorna ora</Button>
      )}
      {view.percent !== null && (
        <DownloadBar label="Download della nuova versione" percent={view.percent} />
      )}
      <p className={`status-text small ${view.failed ? 'bad' : ''}`} role="status">
        {view.text}
        {view.download && (
          <> Riprova più tardi, oppure scarica la nuova versione dalla <a href={releases} target="_blank" rel="noreferrer">pagina delle versioni</a>.</>
        )}
      </p>
      <StatusText msg={msg} />
    </>
  );
}

/**
 * «Aggiornamenti»: the newest version, its notes, how to update this copy, and «Controlla adesso» (#261). In Stato,
 * and in the panel of «Nuova versione» in the header (`inPanel`: no section of the page, so no title and address of its own)
 */
export function Updates({ update, version, inPanel = false }: { update: UpdateStatus; version: string; inPanel?: boolean }) {
  const view = updateView(update, version);
  const check = useAction();
  return (
    <div className={inPanel ? 'updates-panel' : 'section'} id={inPanel ? undefined : 'aggiornamenti'}>
      {!inPanel && <h3>Aggiornamenti</h3>}
      <p className="small"><span className={`dot ${view.tone}`} aria-hidden="true" /> {view.text}</p>
      {view.notes && (
        <p className="small"><a href={view.notes.url} target="_blank" rel="noreferrer">{view.notes.label}</a></p>
      )}
      {view.command && (
        <div className="small">
          <p className="small">Come aggiornare: apri il terminale nella cartella di Job Radar e scrivi questo comando.</p>
          <span className="install-command">
            <code>{view.command}</code>
            <CopyButton text={view.command} label="Copia il comando" variant="flat" />
          </span>
        </div>
      )}
      {view.download && (
        <p className="small">
          La nuova versione si scarica dalla <a href={view.download} target="_blank" rel="noreferrer">pagina delle versioni</a>.
        </p>
      )}
      {view.install && <Install view={view.install} releases={update.howUrl} />}
      {view.guide && (
        <p className="small">
          Per aggiornare, segui la <a href={view.guide} target="_blank" rel="noreferrer">guida all'aggiornamento</a>.
        </p>
      )}
      {view.note && <p className="small muted">{view.note}</p>}
      {update.enabled && (
        <div className="add-row">
          <Button variant="secondary" addon={<Icon d={ICON.refresh} />} disabled={check.busy} onClick={() => void check.run(async () => checkedText(await api.checkUpdate()))}>
            {check.busy ? 'Controllo…' : 'Controlla adesso'}
          </Button>
          <StatusText msg={check.msg} />
        </div>
      )}
    </div>
  );
}
