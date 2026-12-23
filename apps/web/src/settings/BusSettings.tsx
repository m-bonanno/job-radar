import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Chip, Stack, Text } from '@viraui/react';
import { api, type TransitFeed, type TransitFeedsState } from '../api.ts';
import { Check } from '../components/Check.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { DownloadBar } from '../components/DownloadBar.tsx';
import { PageLink } from '../components/PageLink.tsx';
import { Group, Hint, Notice, Row, Words } from '../components/Section.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import type { Go } from '../lib/sections.ts';
import { currentText, feedTitle, importing, jobText, MAX_FEEDS, NO_LICENSE } from '../lib/transitFeeds.ts';

/** A feed's company, and whether it is still updated */
const feedName = (feed: TransitFeed) => (
  <>{feedTitle(feed)}{feed.inactive && <> <Chip variant="outline" render={<span />}>non più aggiornato</Chip></>}</>
);
/** Its area and licence */
const feedDetail = (feed: TransitFeed) => (
  <>
    {feed.area && <>{feed.area} · </>}
    {feed.license ? <a href={feed.license} target="_blank" rel="noreferrer">Licenza</a> : NO_LICENSE}
  </>
);

/**
 * Impostazioni → «Autobus» (#111): the bus timetables of the area, from the Mobility Database's catalogue (filtered on
 * the server: the home's position isn't sent). The chosen ones are downloaded and read in the background, then
 * checked once a week; the page asks again while an import runs.
 */
export function BusSettings({ go }: { go: Go }) {
  const [state, setState] = useState<TransitFeedsState>();
  const [error, setError] = useState<string>();
  const [found, setFound] = useState<TransitFeed[]>();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirmStop, setConfirmStop] = useState(false);
  const findButton = useRef<HTMLButtonElement>(null);
  const search = useAction();
  const action = useAction(8000);

  const load = useCallback(() => {
    api.transitFeeds().then((s) => {
      setState(s);
      setError(undefined);
    }).catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, []);
  useEffect(load, [load]);
  const running = importing(state?.job ?? null);
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(load, 1500);
    return () => window.clearInterval(t);
  }, [running, load]);

  if (error) return <Words color="var(--bad)">{error}</Words>;
  if (!state) return <Hint>Caricamento…</Hint>;
  const current = currentText(state);
  const job = jobText(state.job);

  const find = () => search.run(async () => {
    const { feeds } = await api.transitCatalog();
    setFound(feeds);
    setPicked(new Set(state.chosen.map((f) => f.id).filter((id) => feeds.some((f) => f.id === id))));
    return feeds.length ? undefined : "Il catalogo non ha orari per la zona di casa: «Come arrivare» resta nascosto.";
  });
  const toggle = (id: string, on: boolean) => {
    const next = new Set(picked);
    if (on) next.add(id);
    else next.delete(id);
    setPicked(next);
  };

  return (
    <>
      <Hint>
        Con gli orari degli autobus della zona, ogni annuncio mostra «Come arrivare» da casa e i minuti di viaggio. Gli
        orari vengono dal <a href="https://mobilitydatabase.org" target="_blank" rel="noreferrer">Mobility Database</a>,
        l'elenco pubblico degli orari dei trasporti: l'elenco si scarica intero e si filtra qui, quindi la posizione di
        casa non esce da questo computer. Gli orari scelti si controllano una volta alla settimana.
      </Hint>
      {current.manual
        ? <Notice tone="attention"><Words>{current.text} Gli orari scelti qui li sostituiscono.</Words></Notice>
        : <Words>{current.text}</Words>}

      {job && (
        <Stack rowGap="m" maxWidth="32rem">
          <Words role="status" color={job.tone === 'bad' ? 'var(--bad)' : job.tone === 'ok' ? 'var(--good)' : undefined}>{job.text}</Words>
          {job.percent !== null && <DownloadBar label="Download degli orari" percent={job.percent} />}
        </Stack>
      )}

      {state.chosen.length > 0 && (
        <Group label="Orari scelti">
          <Stack rowGap="m" hPadding={[0, 0]} render={<ul />}>
            {state.chosen.map((f) => (
              <Stack key={f.id} rowGap="xs" render={<li />}><Text weight="semibold">{feedName(f)}</Text><Hint>{feedDetail(f)}</Hint></Stack>
            ))}
          </Stack>
          <Row>
            <Button variant="secondary" disabled={running || action.busy} onClick={() => action.run(async () => {
              setState(await api.refreshTransitFeeds());
              return undefined;
            })}>Aggiorna gli orari</Button>
            <Button variant="flat" disabled={running || action.busy} onClick={() => setConfirmStop(true)}>Togli gli orari</Button>
          </Row>
        </Group>
      )}
      <ConfirmDialog open={confirmStop} title="Togliere gli orari?" text="Gli annunci non mostreranno più «Come arrivare»."
        confirm="Sì, togli gli orari" cancel="Annulla" back={findButton} onCancel={() => setConfirmStop(false)}
        onConfirm={() => void action.run(async () => {
          setState(await api.stopTransitFeeds());
          return 'Orari tolti.';
        }).then(() => setConfirmStop(false))} />

      {state.homes === 0 ? (
        <Hint>
          Prima serve l'indirizzo di casa in un profilo: gli orari si cercano intorno a casa.{' '}
          <PageLink tab="profile" section="dove" go={go}>Profilo → Dove</PageLink>
        </Hint>
      ) : (
        <Row>
          <Button ref={findButton} variant="secondary" disabled={search.busy || running} onClick={find}>
            {search.busy ? 'Cerco…' : state.chosen.length ? 'Cerca altri orari della zona' : 'Cerca gli orari della zona'}
          </Button>
        </Row>
      )}
      <StatusText msg={search.msg} />

      {found && found.length > 0 && (
        <Group label="Orari che passano vicino a casa" description={`Scegli quelli che servono (al massimo ${MAX_FEEDS}): di solito gli autobus della `
            + "città, poi quelli extraurbani o i treni. In cima i più vicini. Se l'azienda degli autobus della città non c'è, non ha messo i suoi "
            + 'orari nel catalogo.'}>
          <Stack rowGap="s" hPadding={[0, 0]} render={<ul />}>
            {found.map((f) => (
              <Stack key={f.id} render={<li />}>
                <Check label={feedName(f)} description={feedDetail(f)} checked={picked.has(f.id)}
                  disabled={!picked.has(f.id) && picked.size >= MAX_FEEDS} onCheckedChange={(on) => toggle(f.id, on)} />
              </Stack>
            ))}
          </Stack>
          <Row>
            <Button disabled={!picked.size || running || action.busy} onClick={() => action.run(async () => {
              setState(await api.chooseTransitFeeds([...picked]));
              setFound(undefined);
              return 'Scarico gli orari scelti: intanto Job Radar si usa come sempre.';
            })}>Usa gli orari scelti</Button>
            <Button variant="flat" onClick={() => setFound(undefined)}>Annulla</Button>
          </Row>
        </Group>
      )}
      <StatusText msg={action.msg} />
    </>
  );
}
