import { Button, Stack } from '@viraui/react';
import { api, type UpdateStatus } from '../api.ts';
import { DownloadBar } from '../components/DownloadBar.tsx';
import { Icon, ICON } from '../components/Icon.tsx';
import { Hint, Row, Section, Words } from '../components/Section.tsx';
import { StatusText } from '../components/Status.tsx';
import { Command } from '../components/Steps.tsx';
import { useAction } from '../hooks/useAction.ts';
import { checkedText, type InstallView, updateView } from '../lib/updates.ts';

/** «Aggiorna ora» in the desktop app: the button, then how it goes (the `update` event), or why it didn't work */
function Install({ view, releases }: { view: InstallView; releases: string }) {
  const { busy, msg, run } = useAction();
  return (
    <>
      <Words>Per aggiornare basta un clic: Job Radar scarica la nuova versione, si riavvia e tiene i tuoi dati.</Words>
      {view.button && (
        <Row>
          <Button variant="primary" disabled={busy} onClick={() => void run(async () => {
            await api.installUpdate();
          })}>Aggiorna ora</Button>
        </Row>
      )}
      {view.percent !== null && (
        <DownloadBar label="Download della nuova versione" percent={view.percent} />
      )}
      <Hint role="status" className="status-text" color={view.failed ? 'var(--bad)' : undefined}>
        {view.text}
        {view.download && (
          <> Riprova più tardi, oppure scarica la nuova versione dalla <a href={releases} target="_blank" rel="noreferrer">pagina delle versioni</a>.</>
        )}
      </Hint>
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
  const parts = (
    <>
      <Words><span className={`dot ${view.tone}`} aria-hidden="true" /> {view.text}</Words>
      {view.notes && <Words><a href={view.notes.url} target="_blank" rel="noreferrer">{view.notes.label}</a></Words>}
      {view.command && (
        <Stack rowGap="s">
          <Words>Come aggiornare: apri il terminale nella cartella di Job Radar e scrivi questo comando.</Words>
          <Command text={view.command} label="Copia il comando" />
        </Stack>
      )}
      {view.download && (
        <Words>La nuova versione si scarica dalla <a href={view.download} target="_blank" rel="noreferrer">pagina delle versioni</a>.</Words>
      )}
      {view.install && <Install view={view.install} releases={update.howUrl} />}
      {view.guide && (
        <Words>Per aggiornare, segui la <a href={view.guide} target="_blank" rel="noreferrer">guida all&apos;aggiornamento</a>.</Words>
      )}
      {view.note && <Hint>{view.note}</Hint>}
      {update.enabled && (
        <Row columnGap="m">
          <Button size="s" variant="secondary" addon={<Icon d={ICON.refresh} />} disabled={check.busy}
            onClick={() => void check.run(async () => checkedText(await api.checkUpdate()))}>
            {check.busy ? 'Controllo…' : 'Controlla adesso'}
          </Button>
          <StatusText msg={check.msg} />
        </Row>
      )}
    </>
  );
  return inPanel ? <Stack rowGap="m">{parts}</Stack> : <Section id="aggiornamenti" title="Aggiornamenti" level={3}>{parts}</Section>;
}
