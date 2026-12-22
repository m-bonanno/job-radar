import { useCallback, useEffect, useState } from 'react';
import { Field } from '@base-ui/react/field';
import { Checkbox } from '@viraui/react';
import { api, type TransitFeed, type TransitFeedsState } from '../api.ts';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import type { Go } from '../lib/sections.ts';
import { currentText, feedTitle, importing, jobText, MAX_FEEDS, NO_LICENSE } from '../lib/transitFeeds.ts';

/** A feed's company, and whether it is still updated */
const feedName = (feed: TransitFeed) => (
  <>{feedTitle(feed)}{feed.inactive && <span className="model-tag soft">non più aggiornato</span>}</>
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

  if (error) return <p className="status-text bad">{error}</p>;
  if (!state) return <p className="muted small">Caricamento…</p>;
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
    <div className="stack">
      <p className="hint">
        Con gli orari degli autobus della zona, ogni annuncio mostra «Come arrivare» da casa e i minuti di viaggio. Gli
        orari vengono dal <a href="https://mobilitydatabase.org" target="_blank" rel="noreferrer">Mobility Database</a>,
        l'elenco pubblico degli orari dei trasporti: l'elenco si scarica intero e si filtra qui, quindi la posizione di
        casa non esce da questo computer. Gli orari scelti si controllano una volta alla settimana.
      </p>
      <p className={current.manual ? 'caution' : undefined}>
        {current.text}
        {current.manual && ' Gli orari scelti qui li sostituiscono.'}
      </p>

      {job && (
        <div className="stack">
          <p className={`status-text ${job.tone === 'bad' ? 'bad' : job.tone === 'ok' ? 'ok' : ''}`} role="status">{job.text}</p>
          {job.percent !== null && (
            <div className="progress" role="progressbar" aria-label="Download degli orari" aria-valuemin={0} aria-valuemax={100}
              aria-valuenow={job.percent}>
              <span style={{ width: `${job.percent}%` }} />
            </div>
          )}
        </div>
      )}

      {state.chosen.length > 0 && (
        <div className="field">
          <span>Orari scelti</span>
          <ul className="feed-list">
            {state.chosen.map((f) => <li key={f.id}><strong>{feedName(f)}</strong><div className="muted small">{feedDetail(f)}</div></li>)}
          </ul>
          <div className="add-row">
            <button type="button" className="btn" disabled={running || action.busy} onClick={() => action.run(async () => {
              setState(await api.refreshTransitFeeds());
              return undefined;
            })}>Aggiorna gli orari</button>
            {confirmStop ? (
              <>
                <span>Togliere gli orari? Gli annunci non mostreranno più «Come arrivare».</span>
                <button type="button" className="btn danger" disabled={running || action.busy} onClick={() => action.run(async () => {
                  setState(await api.stopTransitFeeds());
                  setConfirmStop(false);
                  return 'Orari tolti.';
                })}>Sì, togli gli orari</button>
                <button type="button" className="btn" autoFocus onClick={() => setConfirmStop(false)}>Annulla</button>
              </>
            ) : (
              <button type="button" className="btn ghost" disabled={running || action.busy} onClick={() => setConfirmStop(true)}>Togli gli orari</button>
            )}
          </div>
        </div>
      )}

      {state.homes === 0 ? (
        <p className="hint">
          Prima serve l'indirizzo di casa in un profilo: gli orari si cercano intorno a casa.{' '}
          <button type="button" className="link" onClick={() => go('profile', 'dove')}>Profilo → Dove</button>
        </p>
      ) : (
        <div>
          <button type="button" className="btn" disabled={search.busy || running} onClick={find}>
            {search.busy ? 'Cerco…' : state.chosen.length ? 'Cerca altri orari della zona' : 'Cerca gli orari della zona'}
          </button>
        </div>
      )}
      <StatusText msg={search.msg} />

      {found && found.length > 0 && (
        <fieldset className="field">
          <legend>Orari che passano vicino a casa</legend>
          <small className="hint">
            Scegli quelli che servono (al massimo {MAX_FEEDS}): di solito gli autobus della città, poi quelli extraurbani
            o i treni. In cima i più vicini. Se l'azienda degli autobus della città non c'è, non ha messo i suoi orari
            nel catalogo.
          </small>
          <ul className="feed-list">
            {found.map((f) => (
              <li key={f.id}>
                <Field.Root>
                  <Checkbox size="m" label={feedName(f)} description={feedDetail(f)} checked={picked.has(f.id)}
                    disabled={!picked.has(f.id) && picked.size >= MAX_FEEDS} onCheckedChange={(on) => toggle(f.id, on)} />
                </Field.Root>
              </li>
            ))}
          </ul>
          <div className="add-row">
            <button type="button" className="btn primary" disabled={!picked.size || running || action.busy} onClick={() => action.run(async () => {
              setState(await api.chooseTransitFeeds([...picked]));
              setFound(undefined);
              return 'Scarico gli orari scelti: intanto Job Radar si usa come sempre.';
            })}>Usa gli orari scelti</button>
            <button type="button" className="btn ghost" onClick={() => setFound(undefined)}>Annulla</button>
          </div>
        </fieldset>
      )}
      <StatusText msg={action.msg} />
    </div>
  );
}
