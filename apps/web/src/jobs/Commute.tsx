import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { Button, ButtonLink, Chip, Stack, Text, Textfield } from '@viraui/react';
import { assumedShift, isWeekend, mapsDirectionsUrl } from '../../../../shared/rules.ts';
import { api, type BusLeg, type Itinerary, type Match, type Profile, type RouteResult, type TransitDay, type WalkLeg, type Workplace } from '../api.ts';
import { Folded } from '../components/Folded.tsx';
import { Icon, ICON } from '../components/Icon.tsx';
import { Hint, Item, Notice, Row, Strong, Words } from '../components/Section.tsx';
import { Segmented } from '../components/Segmented.tsx';
import { StatusText } from '../components/Status.tsx';
import { Tip } from '../components/Tip.tsx';
import { useAction } from '../hooks/useAction.ts';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
import { useDirty } from '../lib/dirty.ts';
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

/** "Come arrivare": bus itineraries from home to the workplace and back */
export function CommutePanel(props: { m: Match; profile: Profile; onChange: (m: Match) => void }) {
  const { m, profile, onChange } = props;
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
    <Stack rowGap="l">
      <Stack rowGap="m">
        <Segmented named label="Giorno" options={days} value={day} onChange={pickDay} />
        <Segmented named label="Orario di lavoro" value={preset} onChange={setPreset}
          options={[...options.map((p) => ({ id: p.id, label: `${p.label} ${hhmm(p.start)}–${hhmm(p.end)}` })), { id: 'custom', label: 'Personalizzato' }]} />
        {preset === 'custom' && (
          <Row rowGap="m" vAlign="start">
            <Textfield label="Entrata" type="time" value={custom.start} onValueChange={(start) => setCustom({ ...custom, start })} />
            <Textfield label="Uscita" type="time" value={custom.end} onValueChange={(end) => setCustom({ ...custom, end })}
              invalid={!customValid} error="L'uscita deve essere dopo l'entrata" />
          </Row>
        )}
        <Hint>
          Ipotesi: {hhmm(usual.start)}–{hhmm(usual.end)} ({m.partTime ? 'part-time' : 'tempo pieno'}, {isWeekend(day) ? 'orario del sabato e della domenica' : 'orario da lunedì a venerdì'}){preset !== 'usual' && `; ora stai guardando ${hhmm(hours.start)}–${hhmm(hours.end)}`}.
        </Hint>
      </Stack>

      <WorkplaceLine m={m} workplace={work} onChange={onChange} />

      {error && <Words color="var(--bad)">{error}</Words>}
      {loading && !result && <Hint>Calcolo il percorso…</Hint>}
      {result && work?.source === 'area' && (
        <Notice>
          <Words>
            {m.workArea
              ? `L'annuncio dice solo la zona (${m.workArea}), non dove si lavora di preciso: non calcolo un percorso verso il suo centro.`
              : "L'annuncio non dice dove si lavora di preciso, quindi non calcolo un percorso verso il centro del paese."}{' '}
            Se conosci l'indirizzo, scrivilo qui sopra e vedrai come arrivarci.
          </Words>
        </Notice>
      )}
      {result && work?.source !== 'area' && (
        <Stack rowGap="l" className="commute-trips" aria-busy={loading}>
          <TripSection title={`Andata (per arrivare alle ${hhmm(result.start)})`} list={result.outbound} note={result.outboundNote}
            maps={home && workQuery ? mapsDirectionsUrl(home, workQuery) : undefined} />
          {result.workplace && (
            <TripSection title={`Ritorno (dopo le ${hhmm(result.end)})`} list={result.back} note={result.backNote}
              maps={home && workQuery ? mapsDirectionsUrl(workQuery, home) : undefined} />
          )}
          {result.timetable && <Hint>Orari da: {result.timetable}. Controlla sempre prima di partire.</Hint>}
        </Stack>
      )}
    </Stack>
  );
}

function WorkplaceLine(props: { m: Match; workplace: Workplace | null | undefined; onChange: (m: Match) => void }) {
  const { m, workplace, onChange } = props;
  const [editing, setEditing] = useState(false);
  const typed = m.workSource === 'manual' ? m.workAddress ?? '' : '';
  const [text, setText] = useState(typed);
  useDirty(`workplace:${m.profileId}:${m.jobId}`, editing && text.trim() !== typed);
  const save = useAction(5000);
  // Saved, removed or cancelled: the focus goes back to the link that opened the field
  const opener = useReturnFocus(editing);
  const submit = (address: string) => save.run(async () => {
    onChange(await api.setWorkplace(m, address));
    setEditing(false);
    return address ? 'Indirizzo salvato.' : 'Indirizzo rimosso.';
  });

  return (
    <Stack rowGap="m">
      {workplace ? (
        <Words>
          <Strong>Sede:</Strong> {workplace.address ?? m.location ?? 'sconosciuta'}
          <Text tone="muted">
            {' '}· {WORKPLACE_SOURCE[workplace.source]}
            {workplace.approximate && workplace.source !== 'area' && ' (senza numero civico: indicativa)'}
          </Text>
        </Words>
      ) : <Hint>Sede sconosciuta.</Hint>}
      {editing ? (
        <Stack rowGap="m" render={<form onSubmit={(e) => { e.preventDefault(); void submit(text.trim()); }} />}>
          <Textfield label="Indirizzo del posto di lavoro" type="text" value={text} maxLength={200} placeholder="Via, numero civico, città"
            onValueChange={setText} autoFocus />
          <Row>
            <Button type="submit" variant="primary" disabled={save.busy || !text.trim()}>{save.busy ? 'Cerco…' : 'Salva'}</Button>
            {m.workSource === 'manual' && (
              <Button variant="secondary" disabled={save.busy} onClick={() => void submit('')}>Rimuovi</Button>
            )}
            <Button variant="flat" onClick={() => setEditing(false)}>Annulla</Button>
          </Row>
        </Stack>
      ) : (
        <Row>
          <Button size="s" variant="secondary" ref={opener} onClick={() => setEditing(true)}>
            {m.workSource === 'manual' ? 'Modifica indirizzo' : "Scrivi l'indirizzo giusto"}
          </Button>
        </Row>
      )}
      <StatusText msg={save.msg} />
    </Stack>
  );
}

export function TripSection(props: { title: string; list: Itinerary[]; note?: string; maps?: string }) {
  const { title, list, note, maps } = props;
  const bestIndex = Math.max(0, list.findIndex((it) => it.best));
  const [pick, setPick] = useState(bestIndex);
  useEffect(() => setPick(bestIndex), [list, bestIndex]);
  const it = list[pick] ?? list[0];
  return (
    <Stack rowGap="m" render={<section aria-label={title} />}>
      <Item actions={maps && (
        <ButtonLink size="s" variant="secondary" addon={<Icon d={ICON.external} />} href={maps} target="_blank" rel="noreferrer" title="Apri il percorso con i mezzi pubblici in Google Maps">
          Apri in Google Maps
        </ButtonLink>
      )}>
        <Text weight="semibold" render={<h5 />}>{title}</Text>
      </Item>
      {!it ? <Hint>{note ?? 'Nessun percorso trovato.'}</Hint> : (
        <>
          {list.length > 1 && (
            <Segmented label="Alternative" value={String(pick)} onChange={(i) => setPick(Number(i))} options={list.map((x, i) => ({
              id: String(i), label: `${x.legs.some((l) => l.kind === 'bus') ? `Esci ${x.leave}` : 'A piedi'}${x.best ? ' ★' : ''}`,
            }))} />
          )}
          <Timeline it={it} />
        </>
      )}
    </Stack>
  );
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function Timeline({ it }: { it: Itinerary }) {
  const buses = it.legs.filter((l): l is BusLeg => l.kind === 'bus');
  const summary = buses.length
    ? `${plural(it.minutes, 'minuto', 'minuti')} in tutto · ${buses.length === 1 ? 'nessun cambio' : plural(buses.length - 1, 'cambio', 'cambi')} · ${it.walkMeters} m a piedi`
    : `${plural(it.minutes, 'minuto', 'minuti')} a piedi`;
  return (
    <>
      <Words><Strong>Esci alle {it.leave}</Strong>, arrivi alle <Strong>{it.arrive}</Strong> <Text tone="muted">· {summary}</Text></Words>
      <Stack hPadding={[0, 0]} render={<ol />}>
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
        <Step icon={ICON.flag}><Words>Arrivo alle <Strong>{it.arrive}</Strong></Words></Step>
      </Stack>
    </>
  );
}

/** A step of the way: its icon in a circle, joined to the next by a line (jobs.css), then what to do. `ride`: on board */
function Step({ icon, ride = false, children }: { icon: string; ride?: boolean; children: ReactNode }) {
  return (
    <Stack direction="row" columnGap="m" className={ride ? 'step ride' : 'step'} render={<li />}>
      <span className="step-icon"><Icon d={icon} /></span>
      <Stack rowGap="m" minWidth="0" vPadding={['s', 'l']}>{children}</Stack>
    </Stack>
  );
}

const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
/** Minutes between two "HH:MM" (across midnight too) */
const wait = (from: string, to: string) => (minutesOf(to) - minutesOf(from) + 1440) % 1440;

/** Changing bus (or train) at the same stop */
function ChangeStep({ from, to }: { from: BusLeg; to: BusLeg }) {
  return (
    <Step icon={ICON.swap}>
      <Words><Strong>{changeText(from.mode, to.mode)}</Strong> a {prettyStop(to.from)}</Words>
      <Hint>Attesa {plural(wait(from.arrival, to.departure), 'minuto', 'minuti')}</Hint>
    </Step>
  );
}

/** Walking from home, to work, or to another stop to change bus */
function WalkStep({ leg, change }: { leg: WalkLeg; change?: { from: BusLeg; to: BusLeg } }) {
  const target = leg.to === 'lavoro' ? 'al lavoro' : leg.to === 'casa' ? 'a casa' : <>alla fermata <Strong>{prettyStop(leg.to)}</Strong></>;
  return (
    <Step icon={change ? ICON.swap : ICON.walk}>
      {change && <Words><Strong>{changeText(change.from.mode, change.to.mode)}</Strong></Words>}
      <Words>Cammina {plural(leg.minutes, 'minuto', 'minuti')} ({leg.meters} m) {target}</Words>
      {change && (
        <Hint>
          {nextVehicle(change.to.mode)} parte alle {change.to.departure} (attesa {plural(wait(change.from.arrival, change.to.departure) - leg.minutes, 'minuto', 'minuti')})
        </Hint>
      )}
    </Step>
  );
}

function BusStep({ leg }: { leg: BusLeg }) {
  return (
    <Step ride icon={onRails(leg.mode) ? ICON.train : ICON.bus}>
      <Row><Chip variant="secondary">{lineBadge(leg.mode, leg.line)}</Chip> <Words>direzione <Strong>{prettyStop(leg.direction)}</Strong></Words></Row>
      <Words>Sali a <Strong>{prettyStop(leg.from)}</Strong> alle <Strong>{leg.departure}</Strong>{leg.fromApproximate && <Approx />}</Words>
      <Words>
        Scendi a <Strong>{prettyStop(leg.to)}</Strong> alle <Strong>{leg.arrival}</Strong>, dopo {plural(leg.stops, 'fermata', 'fermate')}
        {leg.toApproximate && <Approx />}
      </Words>
      {leg.intermediate.length > 0 && (
        <Folded quiet title="Fermate intermedie">
          <Text size="s" tone="muted" render={<ol />}>{leg.intermediate.map((s, i) => <li key={i}>{prettyStop(s)}</li>)}</Text>
        </Folded>
      )}
      <Hint>{leg.route.replace(/_/g, ' ')} · {leg.source}</Hint>
    </Step>
  );
}

const Approx = () => (
  <Text tone="muted"> · <Tip title="posizione indicativa" text="La posizione della fermata è ricavata in modo approssimativo: controlla sul posto." /></Text>
);
