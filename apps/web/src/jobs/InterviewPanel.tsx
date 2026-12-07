import { useEffect, useId, useRef, useState } from 'react';
import { contractLines } from '../../../../shared/pay.ts';
import { whatToBring } from '../../../../shared/interview.ts';
import { mapsDirectionsUrl } from '../../../../shared/rules.ts';
import type { InterviewPrep } from '../../../../shared/types.ts';
import { api, type Match, type Profile, type RouteResult } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { EARLY_MIN, tripAsk, whenText } from '../lib/interview.ts';
import { hhmm } from '../lib/transit.ts';
import { TripSection } from './Commute.tsx';

/** Print this sheet only: everything else on the page is hidden while printing (app.css, «print-one») */
function printOnly(el: HTMLElement | null): void {
  if (!el) return;
  const done = () => {
    document.body.classList.remove('print-one');
    el.classList.remove('print-this');
    window.removeEventListener('afterprint', done);
  };
  document.body.classList.add('print-one');
  el.classList.add('print-this');
  window.addEventListener('afterprint', done);
  window.print();
}

/**
 * «Preparati al colloquio» (#268), in «Dettagli» of a posting in Salvati or Candidature: when the interview is and
 * how to get there for that time, what to bring, the questions they will likely ask (written by the profile's AI,
 * kept with the job), what to ask them, and what the contract must give. Printable, and sendable to Telegram.
 */
export function InterviewPanel(props: {
  m: Match; profile: Profile; interview?: InterviewPrep | null;
  /** Buses and trains on: the trip for the interview's time; else a link to the map */
  bus: boolean;
  telegram: boolean;
  /** Opened from «Preparati al colloquio» on the card (a count: each press brings it into view again) */
  startOpen?: number;
}) {
  const { m, profile, bus, telegram, startOpen } = props;
  const [open, setOpen] = useState(Boolean(startOpen));
  const id = useId();
  const box = useRef<HTMLElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!startOpen) return;
    setOpen(true);
    box.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [startOpen]);

  return (
    <section className="detail-box interview" ref={box}>
      <h4>
        <button type="button" className="commute-toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
          <Icon d={ICON.briefcase} /> Preparati al colloquio
          <Icon d={ICON.chevron} />
        </button>
      </h4>
      {open && (
        <div className="interview-sheet" id={id} ref={sheet}>
          <Sheet m={m} profile={profile} interview={props.interview} bus={bus} telegram={telegram} onPrint={() => printOnly(sheet.current)} />
        </div>
      )}
    </section>
  );
}

function Sheet(props: {
  m: Match; profile: Profile; interview?: InterviewPrep | null; bus: boolean; telegram: boolean; onPrint: () => void;
}) {
  const { m, profile, bus, telegram, onPrint } = props;
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [prep, setPrep] = useState(props.interview ?? null);
  useEffect(() => setPrep(props.interview ?? null), [props.interview]);
  const write = useAction();
  const send = useAction(5000);
  const when = whenText(date, time);
  const place = m.workAddress ?? m.location;
  const home = profile.home?.address;

  return (
    <>
      <h3 className="print-only">Preparati al colloquio: {m.title}{m.company ? ` · ${m.company}` : ''}</h3>
      <div className="add-row no-print">
        <label className="time-field">Giorno <input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label className="time-field">Ora <input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></label>
      </div>
      {when ? <p><strong>Quando:</strong> {when}</p> : <p className="hint no-print">Scrivi giorno e ora del colloquio: ti dico come arrivare in tempo.</p>}
      {place && <p><strong>Dove:</strong> {place}</p>}

      {bus ? <Trip m={m} profile={profile} date={date} time={time} />
        : home && place && (
          <p className="no-print">
            <a href={mapsDirectionsUrl(home, place)} target="_blank" rel="noreferrer">Come arrivare, sulla mappa</a>
          </p>
        )}

      <h5>Cosa portare</h5>
      <ul>{whatToBring(m.asked, profile.has).map((l) => <li key={l}>{l}</li>)}</ul>

      <h5>Cosa ti chiederanno, probabilmente</h5>
      {prep ? (
        <>
          <ol className="interview-questions">
            {prep.questions.map((q) => <li key={q.question}><strong>{q.question}</strong><br /><span className="muted">{q.hint}</span></li>)}
          </ol>
          {prep.toAsk.length > 0 && (
            <>
              <h5>Cosa chiedere tu</h5>
              <ul>{prep.toAsk.map((q) => <li key={q}>{q}</li>)}</ul>
            </>
          )}
        </>
      ) : (
        <p className="hint">Le domande le scrive l&apos;AI del profilo, dal CV e dall&apos;annuncio: non inventa niente che il CV non dica.</p>
      )}
      <div className="add-row no-print">
        <button type="button" className="btn" disabled={write.busy}
          onClick={() => write.run(async () => {
            setPrep(await api.writeInterview(m));
          })}>
          {write.busy ? "L'AI sta scrivendo…" : prep ? 'Riscrivi le domande' : "Scrivi le domande con l'AI"}
        </button>
        <StatusText msg={write.msg} />
      </div>

      <h5>Cosa deve darti il contratto</h5>
      <ul>{contractLines(m).map((l) => <li key={l}>{l}</li>)}</ul>

      <div className="card-actions no-print">
        <button type="button" className="btn" onClick={onPrint}><Icon d={ICON.file} /> Stampa</button>
        {telegram && (
          <button type="button" className="btn" disabled={send.busy}
            onClick={() => send.run(async () => {
              await api.sendInterview(m, when);
              return 'Mandato su Telegram.';
            })}>
            <Icon d={ICON.send} /> Manda su Telegram
          </button>
        )}
        <StatusText msg={send.msg} />
      </div>
    </>
  );
}

/** The trip for the interview's day and time, arriving a little early: the timetable's first ways there */
function Trip(props: { m: Match; profile: Profile; date: string; time: string }) {
  const { m, profile, date, time } = props;
  const ask = tripAsk(date, time, profile);
  const [result, setResult] = useState<RouteResult>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!ask) return;
    let alive = true;
    setError(undefined);
    api.route(m, ask)
      .then((r) => alive && setResult(r))
      .catch((err: unknown) => alive && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      alive = false;
    };
  }, [m.profileId, m.jobId, ask?.day, ask?.start]);
  if (!ask) return null;
  if (error) return <p className="status-text bad">{error}</p>;
  if (!result) return <p className="muted small">Calcolo il percorso…</p>;
  const home = profile.home?.address;
  const work = result.workplace;
  const workQuery = work ? (work.address && work.source !== 'area' ? work.address : `${work.lat},${work.lon}`) : undefined;
  if (!work || work.source === 'area') return result.outboundNote ? <p className="commute-note">{result.outboundNote}</p> : null;
  return (
    <TripSection title={`Come arrivare (per essere lì alle ${hhmm(result.start)}, ${EARLY_MIN} minuti prima)`} list={result.outbound.slice(0, 2)}
      note={result.outboundNote} maps={home && workQuery ? mapsDirectionsUrl(home, workQuery) : undefined} />
  );
}
