import { Fragment, useEffect, useId, useState } from 'react';
import { Button, ButtonLink, Textfield } from '@viraui/react';
import { assumedShift, isWeekend, mapsDirectionsUrl } from '../../../../shared/rules.ts';
import { api, type BusLeg, type Itinerary, type Match, type Profile, type RouteResult, type TransitDay, type WalkLeg, type Workplace } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
import { changeText, hhmm, lineBadge, nextVehicle, onRails, prettyStop, WORKPLACE_SOURCE } from '../lib/transit.ts';

interface Preset {
  id: string;
  label: string;
  start: string;
  end: string;
}

/** Hours to choose from: the profile's usual ones for this kind of job and day first */
function presets(m: Match, profile: Profile, day: TransitDay): Preset[] {
  const usual = assumedShift(profile.commute, m.partTime, day);
  const list: Preset[] = m.partTime
    ? [
        { id: 'usual', label: 'Mattina', ...usual },
        { id: 'pm', label: 'Pomeriggio', start: '14:00', end: '18:00' },
      ]
    : [
        { id: 'usual', label: 'Giornata', ...usual },
        { id: 'am', label: 'Mattina', start: '08:00', end: '14:00' },
        { id: 'pm', label: 'Pomeriggio', start: '14:00', end: '20:00' },
      ];
  // Same hours twice (e.g. the usual ones are 14-18): keep one
  return list.filter((p, i) => list.findIndex((q) => q.start === p.start && q.end === p.end) === i);
}

/** "Come arrivare": bus itineraries from home to the workplace and back, loaded when opened */
export function Commute(props: { m: Match; profile: Profile; onChange: (m: Match) => void }) {
  const { m, profile, onChange } = props;
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <section className="detail-box commute">
      <h4>
        <button type="button" className="commute-toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
          <Icon d={ICON.bus} /> Come arrivare
          {m.busMinutes !== null && <span className="detail-aside">· circa {m.busMinutes} min{m.busWalk ? ' a piedi' : ''}</span>}
          <Icon d={ICON.chevron} />
        </button>
      </h4>
      {open && <CommutePanel id={id} m={m} profile={profile} onChange={onChange} />}
    </section>
  );
}

function CommutePanel(props: { id: string; m: Match; profile: Profile; onChange: (m: Match) => void }) {
  const { id, m, profile, onChange } = props;
  // Monday-Friday uses the profile's timetable period (school or holidays)
  const weekday: TransitDay = profile.commute?.day === 'weekday-holiday' ? 'weekday-holiday' : 'weekday-school';
  const [day, setDay] = useState<TransitDay>(weekday);
  const options = presets(m, profile, day);
  const usual = options[0]!;
  const [preset, setPreset] = useState('usual');
  const [custom, setCustom] = useState({ start: usual.start, end: usual.end });
  // Weekdays and weekends have their own usual hours
  const pickDay = (d: TransitDay) => {
    const next = presets(m, profile, d)[0]!;
    setDay(d);
    setPreset('usual');
    setCustom({ start: next.start, end: next.end });
  };
  const days: { id: TransitDay; label: string }[] = [
    { id: weekday, label: 'Lun–ven' },
    { id: 'saturday', label: 'Sabato' },
    { id: 'sunday', label: 'Domenica' },
  ];
  const hours = preset === 'custom' ? custom : options.find((p) => p.id === preset) ?? usual;
  const [result, setResult] = useState<RouteResult>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const customValid = /^\d\d:\d\d$/.test(custom.start) && /^\d\d:\d\d$/.test(custom.end) && custom.end > custom.start;
  // Reload when the hours, the day or the workplace change
  const workKey = `${m.workSource}|${m.workAddress}`;

  useEffect(() => {
    if (preset === 'custom' && !customValid) return;
    let alive = true;
    setLoading(true);
    setError(undefined);
    api.route(m, { day, start: hours.start, end: hours.end })
      .then((r) => alive && setResult(r))
      .catch((err: unknown) => alive && setError(err instanceof Error ? err.message : String(err)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [m.profileId, m.jobId, day, hours.start, hours.end, workKey]);

  const home = profile.home?.address;
  const work = result?.workplace;
  const workQuery = work ? (work.address && work.source !== 'area' ? work.address : `${work.lat},${work.lon}`) : undefined;

  return (
    <div className="commute-panel" id={id}>
      <div className="commute-controls">
        <div className="field compact">
          <span>Giorno</span>
          <div className="segmented" role="group" aria-label="Giorno">
            {days.map((d) => (
              <button key={d.id} type="button" aria-pressed={day === d.id} onClick={() => pickDay(d.id)}>{d.label}</button>
            ))}
          </div>
        </div>
        <div className="field compact">
          <span>Orario di lavoro</span>
          <div className="segmented wrap" role="group" aria-label="Orario di lavoro">
            {[...options, { id: 'custom', label: 'Personalizzato', start: '', end: '' }].map((p) => (
              <button key={p.id} type="button" aria-pressed={preset === p.id} onClick={() => setPreset(p.id)}>
                {p.label}{p.start && ` ${hhmm(p.start)}–${hhmm(p.end)}`}
              </button>
            ))}
          </div>
        </div>
        {preset === 'custom' && (
          <div className="add-row">
            <label className="time-field">Entrata <Textfield type="time" value={custom.start} onValueChange={(start) => setCustom({ ...custom, start })} /></label>
            <label className="time-field">Uscita <Textfield type="time" value={custom.end} onValueChange={(end) => setCustom({ ...custom, end })} /></label>
            {!customValid && <span className="status-text bad">L'uscita deve essere dopo l'entrata</span>}
          </div>
        )}
        <p className="hint">
          Ipotesi: {hhmm(usual.start)}–{hhmm(usual.end)} ({m.partTime ? 'part-time' : 'tempo pieno'}, {isWeekend(day) ? 'orario del sabato e della domenica' : 'orario da lunedì a venerdì'}){preset !== 'usual' && `; ora stai guardando ${hhmm(hours.start)}–${hhmm(hours.end)}`}.
        </p>
      </div>

      <WorkplaceLine m={m} workplace={work} onChange={onChange} />

      {error && <p className="status-text bad">{error}</p>}
      {loading && !result && <p className="muted small">Calcolo il percorso…</p>}
      {result && work?.source === 'area' && (
        <p className="commute-note">
          {m.workArea
            ? `L'annuncio dice solo la zona (${m.workArea}), non dove si lavora di preciso: non calcolo un percorso verso il suo centro.`
            : "L'annuncio non dice dove si lavora di preciso, quindi non calcolo un percorso verso il centro del paese."}
          Se conosci l'indirizzo, scrivilo qui sopra e vedrai come arrivarci.
        </p>
      )}
      {result && work?.source !== 'area' && (
        <div className={`commute-trips ${loading ? 'is-loading' : ''}`} aria-busy={loading}>
          <TripSection title={`Andata (per arrivare alle ${hhmm(result.start)})`} list={result.outbound} note={result.outboundNote}
            maps={home && workQuery ? mapsDirectionsUrl(home, workQuery) : undefined} />
          {result.workplace && (
            <TripSection title={`Ritorno (dopo le ${hhmm(result.end)})`} list={result.back} note={result.backNote}
              maps={home && workQuery ? mapsDirectionsUrl(workQuery, home) : undefined} />
          )}
          {result.timetable && <p className="muted small">Orari da: {result.timetable}. Controlla sempre prima di partire.</p>}
        </div>
      )}
    </div>
  );
}

function WorkplaceLine(props: { m: Match; workplace: Workplace | null | undefined; onChange: (m: Match) => void }) {
  const { m, workplace, onChange } = props;
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(m.workSource === 'manual' ? m.workAddress ?? '' : '');
  const save = useAction(5000);
  // Saved, removed or cancelled: the focus goes back to the link that opened the field
  const opener = useReturnFocus(editing);
  const submit = (address: string) => save.run(async () => {
    onChange(await api.setWorkplace(m, address));
    setEditing(false);
    return address ? 'Indirizzo salvato.' : 'Indirizzo rimosso.';
  });

  return (
    <div className="workplace">
      {workplace ? (
        <p>
          <strong>Sede:</strong> {workplace.address ?? m.location ?? 'sconosciuta'}
          <span className="muted"> · {WORKPLACE_SOURCE[workplace.source]}</span>
          {workplace.approximate && workplace.source !== 'area' && <span className="muted"> (senza numero civico: indicativa)</span>}
        </p>
      ) : (
        <p className="muted">Sede sconosciuta.</p>
      )}
      {editing ? (
        <form className="add-row" onSubmit={(e) => { e.preventDefault(); void submit(text.trim()); }}>
          <div className="grow"><Textfield type="text" value={text} maxLength={200} placeholder="Via, numero civico, città" aria-label="Indirizzo del posto di lavoro"
            onValueChange={setText} autoFocus fullWidth /></div>
          <Button type="submit" variant="primary" disabled={save.busy || !text.trim()}>{save.busy ? 'Cerco…' : 'Salva'}</Button>
          {m.workSource === 'manual' && (
            <Button variant="secondary" disabled={save.busy} onClick={() => void submit('')}>Rimuovi</Button>
          )}
          <Button variant="flat" onClick={() => setEditing(false)}>Annulla</Button>
        </form>
      ) : (
        <button type="button" className="link" ref={opener} onClick={() => setEditing(true)}>
          {m.workSource === 'manual' ? 'Modifica indirizzo' : "Scrivi l'indirizzo giusto"}
        </button>
      )}
      <StatusText msg={save.msg} />
    </div>
  );
}

export function TripSection(props: { title: string; list: Itinerary[]; note?: string; maps?: string }) {
  const { title, list, note, maps } = props;
  const bestIndex = Math.max(0, list.findIndex((it) => it.best));
  const [pick, setPick] = useState(bestIndex);
  useEffect(() => setPick(bestIndex), [list, bestIndex]);
  const it = list[pick] ?? list[0];
  return (
    <section className="trip" aria-label={title}>
      <div className="trip-head">
        <h5>{title}</h5>
        <span className="spacer" />
        {maps && (
          <ButtonLink variant="secondary" addon={<Icon d={ICON.external} />} href={maps} target="_blank" rel="noreferrer" title="Apri il percorso con i mezzi pubblici in Google Maps">
            Apri in Google Maps
          </ButtonLink>
        )}
      </div>
      {!it ? (
        <p className="muted small">{note ?? 'Nessun percorso trovato.'}</p>
      ) : (
        <>
          {list.length > 1 && (
            <div className="segmented wrap trip-choices" role="group" aria-label="Alternative">
              {list.map((x, i) => (
                <button key={i} type="button" aria-pressed={i === pick} onClick={() => setPick(i)}>
                  {x.legs.some((l) => l.kind === 'bus') ? `Esci ${x.leave}` : 'A piedi'}{x.best ? ' ★' : ''}
                </button>
              ))}
            </div>
          )}
          <Timeline it={it} />
        </>
      )}
    </section>
  );
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function Timeline({ it }: { it: Itinerary }) {
  const buses = it.legs.filter((l): l is BusLeg => l.kind === 'bus');
  const summary = buses.length
    ? `${plural(it.minutes, 'minuto', 'minuti')} in tutto · ${buses.length === 1 ? 'nessun cambio' : plural(buses.length - 1, 'cambio', 'cambi')} · ${it.walkMeters} m a piedi`
    : `${plural(it.minutes, 'minuto', 'minuti')} a piedi`;
  return (
    <div className="timeline-wrap">
      <p className="trip-summary"><strong>Esci alle {it.leave}</strong>, arrivi alle <strong>{it.arrive}</strong> <span className="muted">· {summary}</span></p>
      <ol className="timeline">
        {it.legs.map((leg, i) => {
          const prev = it.legs[i - 1];
          if (leg.kind === 'walk') {
            const next = it.legs[i + 1];
            return <WalkStep key={i} leg={leg} change={prev?.kind === 'bus' && next?.kind === 'bus' ? { from: prev, to: next } : undefined} />;
          }
          return (
            <Fragment key={i}>
              {prev?.kind === 'bus' && <ChangeStep from={prev} to={leg} />}
              <BusStep leg={leg} />
            </Fragment>
          );
        })}
        <li className="step end">
          <span className="step-icon"><Icon d={ICON.flag} /></span>
          <div>Arrivo alle <strong>{it.arrive}</strong></div>
        </li>
      </ol>
    </div>
  );
}

const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
/** Minutes between two "HH:MM" (across midnight too) */
const wait = (from: string, to: string) => (minutesOf(to) - minutesOf(from) + 1440) % 1440;

/** Changing bus (or train) at the same stop */
function ChangeStep({ from, to }: { from: BusLeg; to: BusLeg }) {
  return (
    <li className="step change">
      <span className="step-icon"><Icon d={ICON.swap} /></span>
      <div>
        <div><strong>{changeText(from.mode, to.mode)}</strong> a {prettyStop(to.from)}</div>
        <div className="muted small">Attesa {plural(wait(from.arrival, to.departure), 'minuto', 'minuti')}</div>
      </div>
    </li>
  );
}

/** Walking from home, to work, or to another stop to change bus */
function WalkStep({ leg, change }: { leg: WalkLeg; change?: { from: BusLeg; to: BusLeg } }) {
  const target = leg.to === 'lavoro' ? 'al lavoro' : leg.to === 'casa' ? 'a casa' : <>alla fermata <strong>{prettyStop(leg.to)}</strong></>;
  return (
    <li className={`step walk ${change ? 'change' : ''}`}>
      <span className="step-icon"><Icon d={change ? ICON.swap : ICON.walk} /></span>
      <div>
        {change && <div><strong>{changeText(change.from.mode, change.to.mode)}</strong></div>}
        <div>Cammina {plural(leg.minutes, 'minuto', 'minuti')} ({leg.meters} m) {target}</div>
        {change && (
          <div className="muted small">
            {nextVehicle(change.to.mode)} parte alle {change.to.departure} (attesa {plural(wait(change.from.arrival, change.to.departure) - leg.minutes, 'minuto', 'minuti')})
          </div>
        )}
      </div>
    </li>
  );
}

function BusStep({ leg }: { leg: BusLeg }) {
  return (
    <li className="step bus">
      <span className="step-icon"><Icon d={onRails(leg.mode) ? ICON.train : ICON.bus} /></span>
      <div>
        <div>
          <span className="line-badge">{lineBadge(leg.mode, leg.line)}</span> direzione <strong>{prettyStop(leg.direction)}</strong>
        </div>
        <div>Sali a <strong>{prettyStop(leg.from)}</strong> alle <strong>{leg.departure}</strong>{leg.fromApproximate && <Approx />}</div>
        <div>
          Scendi a <strong>{prettyStop(leg.to)}</strong> alle <strong>{leg.arrival}</strong>, dopo {plural(leg.stops, 'fermata', 'fermate')}
          {leg.toApproximate && <Approx />}
        </div>
        {leg.intermediate.length > 0 && (
          <details className="stops-list">
            <summary className="muted small">Fermate intermedie</summary>
            <ol>{leg.intermediate.map((s, i) => <li key={i}>{prettyStop(s)}</li>)}</ol>
          </details>
        )}
        <div className="muted small">{leg.route.replace(/_/g, ' ')} · {leg.source}</div>
      </div>
    </li>
  );
}

function Approx() {
  return <span className="approx" title="Posizione della fermata ricavata in modo approssimativo: controlla sul posto"> · posizione indicativa</span>;
}
