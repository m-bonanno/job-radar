import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, ButtonLink, Stack, Text, Textfield, Title } from '@viraui/react';
import { contractLines } from '../../../../shared/pay.ts';
import { whatToBring } from '../../../../shared/interview.ts';
import { mapsDirectionsUrl } from '../../../../shared/rules.ts';
import type { InterviewPrep } from '../../../../shared/types.ts';
import { api, type Match, type Profile, type RouteResult } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { printOnly } from '../components/printOnly.ts';
import { Hint, Notice, Row, Strong, Words } from '../components/Section.tsx';
import { StatusText } from '../components/Status.tsx';
import { Bullets, Steps } from '../components/Steps.tsx';
import { useAction } from '../hooks/useAction.ts';
import { EARLY_MIN, tripAsk, whenText } from '../lib/interview.ts';
import { hhmm } from '../lib/transit.ts';
import { TripSection } from './Commute.tsx';

/** The day and time typed for each posting's interview: they outlive its page, closed to look at another one, not a reload */
const typedFor = new Map<string, { date: string; time: string }>();

/**
 * «Preparati al colloquio» (#268), for a posting in Salvati or Candidature: when the interview is and how to get there
 * for that time, what to bring, the questions they will likely ask (written by the profile's AI, kept with the job),
 * what to ask them, and what the contract must give. Printable, and sendable to Telegram.
 */
export function InterviewPanel(props: {
  m: Match; profile: Profile; interview?: InterviewPrep | null;
  /** Buses and trains on: the trip for the interview's time; else a link to the map */
  bus: boolean;
  telegram: boolean;
}) {
  const sheet = useRef<HTMLElement>(null);
  return (
    <Stack rowGap="l" className="interview-sheet" ref={sheet}>
      <Sheet {...props} onPrint={() => printOnly(sheet.current)} />
    </Stack>
  );
}

function Sheet(props: {
  m: Match; profile: Profile; interview?: InterviewPrep | null; bus: boolean; telegram: boolean; onPrint: () => void;
}) {
  const { m, profile, bus, telegram, onPrint } = props;
  const key = `${m.profileId}|${m.jobId}`;
  const [{ date, time }, setTyped] = useState(() => typedFor.get(key) ?? { date: '', time: '' });
  const type = (patch: { date?: string; time?: string }) => {
    typedFor.set(key, { date, time, ...patch });
    setTyped({ date, time, ...patch });
  };
  const [prep, setPrep] = useState(props.interview ?? null);
  useEffect(() => setPrep(props.interview ?? null), [props.interview]);
  const write = useAction();
  const send = useAction(5000);
  const when = whenText(date, time);
  const place = m.workAddress ?? m.location;
  const home = profile.home?.address;

  return (
    <>
      <Title size="5" className="print-only" render={<h3 />}>Preparati al colloquio: {m.title}{m.company ? ` · ${m.company}` : ''}</Title>
      <Stack rowGap="m">
        <Row rowGap="m" className="no-print">
          <Textfield label="Giorno" type="date" value={date} onValueChange={(v) => type({ date: v })} />
          <Textfield label="Ora" type="time" value={time} onValueChange={(v) => type({ time: v })} />
        </Row>
        {when ? <Words><Strong>Quando:</Strong> {when}</Words>
          : <Hint className="no-print">Scrivi giorno e ora del colloquio: ti dico come arrivare in tempo.</Hint>}
        {place && <Words><Strong>Dove:</Strong> {place}</Words>}
        {!bus && home && place && (
          <Row className="no-print">
            <ButtonLink size="s" variant="secondary" addon={<Icon d={ICON.external} />} href={mapsDirectionsUrl(home, place)} target="_blank" rel="noreferrer">
              Come arrivare, sulla mappa
            </ButtonLink>
          </Row>
        )}
      </Stack>

      {bus && <Trip m={m} profile={profile} date={date} time={time} />}

      <SheetPart title="Cosa portare"><Bullets items={whatToBring(m.asked, profile.has)} /></SheetPart>

      <SheetPart title="Cosa ti chiederanno, probabilmente">
        {prep
          ? <Steps steps={prep.questions.map((q) => <><Strong>{q.question}</Strong><br /><Text tone="muted">{q.hint}</Text></>)} />
          : <Hint>Le domande le scrive l&apos;AI del profilo, dal CV e dall&apos;annuncio: non inventa niente che il CV non dica.</Hint>}
      </SheetPart>
      {prep && prep.toAsk.length > 0 && <SheetPart title="Cosa chiedere tu"><Bullets items={prep.toAsk} /></SheetPart>}
      <Row className="no-print">
        <Button variant="secondary" disabled={write.busy}
          onClick={() => write.run(async () => {
            setPrep(await api.writeInterview(m));
          })}>
          {write.busy ? "L'AI sta scrivendo…" : prep ? 'Riscrivi le domande' : "Scrivi le domande con l'AI"}
        </Button>
        <StatusText msg={write.msg} />
      </Row>

      <SheetPart title="Cosa deve darti il contratto"><Bullets items={contractLines(m)} /></SheetPart>

      <Row className="no-print">
        <Button variant="secondary" addon={<Icon d={ICON.file} />} onClick={onPrint}>Stampa</Button>
        {telegram && (
          <Button variant="secondary" addon={<Icon d={ICON.send} />} disabled={send.busy}
            onClick={() => send.run(async () => {
              await api.sendInterview(m, when);
              return 'Mandato su Telegram.';
            })}>
            Manda su Telegram
          </Button>
        )}
        <StatusText msg={send.msg} />
      </Row>
    </>
  );
}

/** A part of the sheet under its name, smaller than the name of what holds it */
export function SheetPart({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Stack rowGap="m">
      <Text weight="semibold" render={<h5 />}>{title}</Text>
      {children}
    </Stack>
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
  if (error) return <Words color="var(--bad)">{error}</Words>;
  if (!result) return <Hint>Calcolo il percorso…</Hint>;
  const home = profile.home?.address;
  const work = result.workplace;
  const workQuery = work ? (work.address && work.source !== 'area' ? work.address : `${work.lat},${work.lon}`) : undefined;
  if (!work || work.source === 'area') return result.outboundNote ? <Notice><Words>{result.outboundNote}</Words></Notice> : null;
  return (
    <TripSection title={`Come arrivare (per essere lì alle ${hhmm(result.start)}, ${EARLY_MIN} minuti prima)`} list={result.outbound.slice(0, 2)}
      note={result.outboundNote} maps={home && workQuery ? mapsDirectionsUrl(home, workQuery) : undefined} />
  );
}
