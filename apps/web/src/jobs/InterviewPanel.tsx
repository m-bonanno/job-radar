import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, ButtonLink, Stack, Text, Title } from '@viraui/react';
import { contractLines } from '../../../../shared/pay.ts';
import { callLink, dayAndTime, interviewAhead, interviewPlace, whatToBring } from '../../../../shared/interview.ts';
import { mapsDirectionsUrl } from '../../../../shared/rules.ts';
import type { InterviewPrep } from '../../../../shared/types.ts';
import { api, type Interview, type Match, type Profile, type RouteResult } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { printOnly } from '../components/printOnly.ts';
import { Hint, Notice, Row, Strong, Words } from '../components/Section.tsx';
import { StatusText } from '../components/Status.tsx';
import { Bullets, Steps } from '../components/Steps.tsx';
import { useAction } from '../hooks/useAction.ts';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
import { EARLY_MIN, tripAsk } from '../lib/interview.ts';
import { hhmm } from '../lib/transit.ts';
import type { StateChange } from './CardActions.tsx';
import { TripSection } from './Commute.tsx';
import { CallLink, InterviewForm, interviewToSave, interviewWhere } from './NextInterview.tsx';

interface PanelProps {
  m: Match;
  profile: Profile;
  interview?: InterviewPrep | null;
  /** Buses and trains on: the trip for the interview's time; else a link to the map */
  bus: boolean;
  telegram: boolean;
  onChange: StateChange;
}

/**
 * «Preparati al colloquio» (#268), for a posting in Salvati or Candidature: when the interview is (its form, until it has
 * a day) and how to get there for that time, what to bring, the questions they will likely ask (written by the profile's
 * AI, kept with the job), what to ask them, and what the contract must give. Printable, and sendable to Telegram.
 */
export function InterviewPanel(props: PanelProps) {
  const sheet = useRef<HTMLElement>(null);
  return (
    <Stack rowGap="l" className="interview-sheet" ref={sheet}>
      <Sheet {...props} onPrint={() => printOnly(sheet.current)} />
    </Stack>
  );
}

function Sheet(props: PanelProps & { onPrint: () => void }) {
  const { m, profile, bus, telegram, onChange, onPrint } = props;
  const next = interviewAhead(m);
  const i = next && !next.over ? next.interview : null;
  const [prep, setPrep] = useState(props.interview ?? null);
  useEffect(() => setPrep(props.interview ?? null), [props.interview]);
  const write = useAction();
  const send = useAction(5000);
  const place = (!i || i.mode === 'place') && interviewPlace(m, i ?? { where: '' });
  // Saved here: the focus goes to what is in the place of the form, which says it
  const when = useReturnFocus<HTMLElement>(!next);
  const home = profile.home?.address;
  /** The sheet leaves (printed, on Telegram) with the day that is saved, not with one only typed */
  const leaves = (sheet: () => Promise<string | void> | void) => send.run(async () => {
    if (interviewToSave(m)) throw new Error('Salva prima il colloquio.');
    return sheet();
  });
  // Saved, a past one too: «Salva prima il colloquio.» is no longer so
  const saved = m.application?.interview;
  useEffect(send.clear, [send.clear, saved?.at, saved?.mode, saved?.where]);

  return (
    <>
      <Title size="5" className="print-only" render={<h3 />}>Preparati al colloquio: {m.title}{m.company ? ` · ${m.company}` : ''}</Title>
      <Stack rowGap="m">
        {i ? (
          <Stack rowGap="m" tabIndex={-1} ref={when}>
            <Words><Strong>Quando:</Strong> {dayAndTime(i)}</Words>
            <Words><Strong>Dove:</Strong> {interviewWhere(m, i)}</Words>
            {i.mode === 'online' && callLink(i.where) && <Row className="no-print"><CallLink i={i} /></Row>}
          </Stack>
        ) : m.application?.stage === 'interview' && m.userState === 'applied' ? (
          <Hint className="no-print" tabIndex={-1} ref={when}>
            {m.application.interview ? 'Se ne hai un altro, premi «Ho un altro colloquio» qui sopra, nella candidatura.'
              : `Scrivi giorno e ora qui sopra, nella candidatura${bus ? ': ti dico come arrivare in tempo' : ''}.`}
          </Hint>
        ) : <InterviewForm m={m} telegram={telegram && profile.notify.telegram} onChange={onChange} />}
        {!i && place && <Words><Strong>Dove:</Strong> {place}</Words>}
        {!bus && home && place && (
          <Row className="no-print">
            <ButtonLink size="s" variant="secondary" addon={<Icon d={ICON.external} />} href={mapsDirectionsUrl(home, place)} target="_blank" rel="noreferrer">
              Come arrivare, sulla mappa
            </ButtonLink>
          </Row>
        )}
      </Stack>

      {bus && i?.mode === 'place' && <Trip m={m} profile={profile} i={i} />}

      {(!i || i.mode === 'place') && <SheetPart title="Cosa portare"><Bullets items={whatToBring(m.asked, profile.has)} /></SheetPart>}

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
        <Button variant="secondary" addon={<Icon d={ICON.file} />} disabled={send.busy} onClick={() => leaves(onPrint)}>Stampa</Button>
        {telegram && (
          <Button variant="secondary" addon={<Icon d={ICON.send} />} disabled={send.busy}
            onClick={() => leaves(async () => {
              await api.sendInterview(m);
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

/** The trip for the interview's day and time, arriving a little early */
function Trip({ m, profile, i }: { m: Match; profile: Profile; i: Interview }) {
  const ask = tripAsk(i);
  const [result, setResult] = useState<RouteResult>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!ask) return;
    let alive = true;
    setError(undefined);
    api.route(m, { ...ask, interview: '1' })
      .then((r) => alive && setResult(r))
      .catch((err: unknown) => alive && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      alive = false;
    };
  }, [m.profileId, m.jobId, i.at, i.zone, i.where, m.workSource, m.workAddress]);
  if (!ask) return null;
  if (error) return <Words color="var(--bad)">{error}</Words>;
  if (!result) return <Hint>Calcolo il percorso…</Hint>;
  return <WayThere profile={profile} i={i} result={result} />;
}

/** The ways the timetable gives, all of them: the recommended one is often the last to leave */
export function WayThere({ profile, i, result }: { profile: Profile; i: Interview; result: RouteResult }) {
  const work = result.workplace;
  // Only the town, or a guess: no way there to give (nor without a home address, as the note below says)
  if (profile.home?.lat !== undefined && !i.where && (!work || work.source === 'area' || work.source === 'branch')) {
    return <Hint className="no-print">Scrivi l&apos;indirizzo con «Cambia» qui sopra, nella candidatura: ti dico come arrivare in tempo.</Hint>;
  }
  if (!work) return result.outboundNote ? <Notice><Words>{result.outboundNote}</Words></Notice> : null;
  const home = profile.home?.address;
  return (
    <TripSection title={`Come arrivare (per essere lì alle ${hhmm(result.start)}, ${EARLY_MIN} minuti prima)`} list={result.outbound}
      note={result.outboundNote} maps={home ? mapsDirectionsUrl(home, work.address || `${work.lat},${work.lon}`) : undefined} />
  );
}
