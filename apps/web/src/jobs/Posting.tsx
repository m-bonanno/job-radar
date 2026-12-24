import { useContext, useEffect, useId, useRef, useState, type ReactNode, type Ref, type RefObject } from 'react';
import { Accordion, Button, ButtonLink, Grid, SROnly, Stack, Surface, Text, Title } from '@viraui/react';
import type { PayNow } from '../../../../shared/career.ts';
import { refusedByCloud } from '../../../../shared/cloudAi.ts';
import { DEFAULT_FOLLOW_UP_DAYS, jobMapsUrl, showDistance, usesTransit } from '../../../../shared/rules.ts';
import { api, type Match, type Profile } from '../api.ts';
import { CardBox } from '../components/CardBox.tsx';
import { Icon, ICON } from '../components/Icon.tsx';
import { ScoreRing, scoreSpoken } from '../components/ScoreRing.tsx';
import { Hint, Row } from '../components/Section.tsx';
import { StatusText, TechDetails } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { useOpened } from '../hooks/useOpened.ts';
import { openCheckTag } from '../lib/expiry.ts';
import { displayTitle } from '../lib/format.ts';
import { canExpire, followUpLine } from '../lib/matches.ts';
import { tasteLine } from '../lib/rating.ts';
import { canSendTo, TelegramContext } from '../lib/telegramReach.ts';
import { TransitContext } from '../lib/transit.ts';
import { ApplicationRow } from './ApplicationRow.tsx';
import { ApplyPanel } from './ApplyPanel.tsx';
import { CardActions, EXPIRED_HINT, FollowUp, type StateChange } from './CardActions.tsx';
import { CommutePanel } from './Commute.tsx';
import { CvForJobPanel } from './CvForJobPanel.tsx';
import { InterviewPanel } from './InterviewPanel.tsx';
import { CardMeta, noScoreNote, StatusLine } from './JobCard.tsx';
import { KeyFacts } from './JobChips.tsx';
import { PlaceReport } from './PlaceReport.tsx';
import { CompanyBox, PostingFacts } from './PostingFacts.tsx';
import { PostingPart, PostingText } from './PostingText.tsx';
import { RateRow } from './RateRow.tsx';
import { Reasons } from './Reasons.tsx';
import { TagRow, WhoWhere } from './WhoWhere.tsx';

/**
 * A heart for «Dai tuoi voti: …», what the ratings taught the AI: the star is only the one you give (#248). Feather's
 * «heart» (MIT), drawn like the other icons
 */
const TASTE_ICON = 'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.6 1-1.1a5.5 5.5 0 0 0 0-7.8z';

/**
 * The open posting, beside the list on a wide screen and in a sheet on a phone: what decides (score, title, who and
 * where, pay, contract, way there) and what to do; then why it got its score, its own text and the parts opened when
 * needed. The buttons stay in sight while reading: at the top on a wide screen, at the bottom of a phone's (viraui-theme.css).
 */
export function Posting({ m, profile, now, today = null, noAi, isNew, phone, why, titleRef, onChange, onRated, onFollowedUp }: {
  m: Match; profile: Profile;
  /** The list's clock, to the minute */
  now: number;
  /** The pay of «La mia carriera», beside the posting's */
  today?: PayNow | null;
  noAi?: boolean; isNew: boolean; phone: boolean;
  /** Stars given in the list (a count): «Perché?» opens here */
  why?: number;
  titleRef?: Ref<HTMLElement>;
  onChange: StateChange;
  onRated: (m: Match) => void;
  onFollowedUp: (jobId: string) => void;
}) {
  const id = useId();
  const transit = useContext(TransitContext);
  const bus = transit && usesTransit(profile);
  const telegram = canSendTo(useContext(TelegramContext), profile.notify);
  const send = useAction(4000);
  const state = useAction(4000);
  // Its page was opened from here: «Hai mandato il CV?» comes by the buttons, and stays
  const [visited, visit] = useOpened(m);
  // The list doesn't carry the text: loaded here (again once the job is scored, the scorer may have fetched it whole)
  const [description, setDescription] = useState<string | null | undefined>(m.description);
  const [full, setFull] = useState<Match>();
  useEffect(() => {
    let alive = true;
    api.match(m.profileId, m.jobId)
      .then((f) => {
        if (!alive) return;
        setDescription(f.description ?? null);
        setFull(f);
      })
      .catch(() => alive && setDescription(null));
    return () => {
      alive = false;
    };
  }, [m.profileId, m.jobId, m.status]);
  // The parts open, and the ones opened so far: what was looked up or typed there stays when they close
  const [parts, setParts] = useState<string[]>([]);
  const seen = useRef(new Set<string>());
  for (const p of parts) seen.current.add(p);
  // «Preparati al colloquio» in the application's box: that part open and in view (#268)
  const interview = useRef<HTMLDivElement>(null);
  const prepare = () => {
    setParts((p) => [...new Set([...p, 'interview'])]);
    requestAnimationFrame(() => interview.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };

  const scored = m.status === 'scored';
  const quiet = m.status === 'filtered' || m.status === 'error';
  const kept = m.userState === 'saved' || m.userState === 'applied';
  const maps = jobMapsUrl(m);
  // Its source no longer finds it (#240): the line by the buttons says what to do
  const gone = Boolean(openCheckTag(m, now)?.gone);
  const followUp = followUpLine(m, visited, gone);
  const expire = canExpire(m) && !followUp;
  // A posting left out by the filters has no «Candidatura»: «Ho inviato la candidatura» is down here
  const sentHere = m.status === 'filtered' && m.userState === 'new' && !followUp?.apply;
  // Something placed that can be wrong: a workplace, the km shown, a bus time
  const placed = scored && (m.workSource !== 'area' || showDistance(m, profile) || m.busMinutes !== null);
  const fromRatings = scored ? tasteLine(m, profile.name) : null;
  const note = noScoreNote(m, now, noAi);
  const company = scored && (m.company || m.trustNotes.length > 0 || m.trust !== null);

  // How tall its buttons are now, «Perché?» open too: what the keyboard reaches stops clear of them (viraui-theme.css)
  const buttons = useRef<HTMLElement>(null);
  useEffect(() => {
    const box = buttons.current!;
    const size = new ResizeObserver(() => box.parentElement!.style.setProperty('--bar', `${box.offsetHeight}px`));
    size.observe(box);
    return () => size.disconnect();
  }, [phone]);

  const rate = { m, onChange: onRated, onState: onChange, startOpen: why };
  const actions = <CardActions m={m} onChange={onChange} onVisit={visit} form={phone ? 'phone' : 'main'} />;
  const followed = <FollowUp m={m} onChange={onChange} visited={visited} gone={gone} />;
  const bar = (
    <Grid.Item fullWidth ref={buttons} className="posting-bar">
      <Stack rowGap="s" render={<Surface border={phone ? 'top' : ['top', 'bottom']} color={quiet ? 2 : 1} hPadding="m" vPadding="s" />}>
        {phone ? <>{followed}<Row>{actions}</Row></> : <><RateRow at="bar" {...rate}>{actions}</RateRow>{followed}</>}
      </Stack>
    </Grid.Item>
  );

  return (
    <CardBox quiet={quiet} frame={!phone} className="posting" templateRows="auto auto minmax(0, 1fr)"
      render={<article data-posting={m.jobId} aria-labelledby={`${id}-title`} />}>
      <ScoreRing m={m} now={now} noAi={noAi} />
      <Stack rowGap="m" hPadding="m" vPadding="m" minWidth="0" className="posting-head">
        <Title size={phone ? '5' : '4'} lineHeight="s" id={`${id}-title`} className="posting-title" tabIndex={-1} ref={titleRef} render={<h3 />}>
          {displayTitle(m.title)}
        </Title>
        <SROnly>{scoreSpoken(m, now, noAi)}</SROnly>
        <Row columnGap="m" rowGap="m" vAlign="baseline">
          <WhoWhere m={m} profile={profile} />
          <CardMeta m={m} now={now} />
        </Row>
        <TagRow m={m} profile={profile} tips />
        <StatusLine m={m} now={now} isNew={isNew} />
        <KeyFacts m={m} profile={profile} today={today} />
      </Stack>
      {!phone && bar}
      <Grid.Item fullWidth className="posting-body">
        <Stack rowGap="l" hPadding="m" vPadding="m">
          {m.userState === 'applied' && (
            <ApplicationRow m={m} followUpDays={profile.notify.followUpDays ?? DEFAULT_FOLLOW_UP_DAYS} telegram={telegram && profile.notify.telegram}
              onChange={onChange} onFollowedUp={onFollowedUp} onPrepare={prepare} />
          )}

          {note && (
            <Stack rowGap="s">
              <Hint>{note}</Hint>
              {m.status === 'error' && m.error && !refusedByCloud(m.error) && <TechDetails text={m.error} />}
            </Stack>
          )}
          {scored && (m.reasons.length > 0 || m.redFlags.length > 0 || fromRatings) && (
            <PostingPart title={`Perché ${m.score} su 100`}>
              <Reasons name={profile.name} pros={m.reasons} cons={m.redFlags} />
              {fromRatings && <Row wrap={false} vAlign="start"><Icon muted d={TASTE_ICON} /><Hint>{fromRatings}</Hint></Row>}
            </PostingPart>
          )}
          {phone && <RateRow at="alone" {...rate} />}

          <PostingText text={description} excerpt={m.excerpt} />

          <Accordion multiple keepMounted value={parts} onValueChange={(v: string[]) => setParts(v)}>
            <Part value="facts" icon={ICON.file} label="Tutti i dati">
              <PostingFacts m={m} profile={profile} now={now} />
            </Part>
            {company && (
              <Part value="company" icon={ICON.briefcase} label={`Azienda: ${m.employer ?? 'non indicata'}`}
                aside={m.trust !== null ? `affidabilità ${m.trust} su 100` : undefined}>
                <CompanyBox m={m} />
              </Part>
            )}
            {(bus || placed) && (
              <Part value="way" icon={ICON.bus} label="Come arrivare"
                aside={bus && m.busMinutes !== null ? `circa ${m.busMinutes} min${m.busWalk ? ' a piedi' : ''}` : undefined}>
                <Stack rowGap="l">
                  {/* Its trips are looked up only once open */}
                  {bus && seen.current.has('way') && <CommutePanel m={m} profile={profile} onChange={onChange} />}
                  {placed && <PlaceReport m={m} busShown={bus} onChange={onChange} />}
                </Stack>
              </Part>
            )}
            {full && m.status !== 'filtered' && (
              <Part value="apply" icon={ICON.mail} label="Candidatura: contatti e lettera">
                <ApplyPanel m={m} contacts={full.contacts} letter={full.letter} onChange={onChange} />
              </Part>
            )}
            {kept && <Part value="cv" icon={ICON.user} label="CV per questo annuncio"><CvForJobPanel m={m} /></Part>}
            {kept && (
              <Part value="interview" icon={ICON.clock} label="Preparati al colloquio" box={interview}>
                <InterviewPanel m={m} profile={profile} interview={full?.interview} bus={bus && seen.current.has('interview')} telegram={telegram}
                  onChange={onChange} />
              </Part>
            )}
          </Accordion>

          {(sentHere || expire || (telegram && scored && m.userState !== 'expired') || maps) && (
            <Row>
              {sentHere && (
                <Button size="s" variant="secondary" addon={<Icon d={ICON.check} />} disabled={state.busy}
                  onClick={() => state.run(async () => onChange(await api.setState(m, 'applied'), m.userState))}>
                  Ho inviato la candidatura
                </Button>
              )}
              {telegram && scored && m.userState !== 'expired' && (
                <Button size="s" variant="flat" addon={<Icon d={ICON.send} />} disabled={send.busy} title="Manda questo annuncio su Telegram"
                  onClick={() => send.run(async () => {
                    const r = await api.resend(m.profileId, { jobId: m.jobId });
                    return r.alreadyThere ? 'Già su Telegram.' : 'Mandato su Telegram.';
                  })}>
                  {send.busy ? 'Invio…' : 'Manda su Telegram'}
                </Button>
              )}
              {maps && (
                <ButtonLink size="s" variant="flat" addon={<Icon d={ICON.map} />} href={maps} target="_blank" rel="noreferrer">Mappa</ButtonLink>
              )}
              {expire && (
                <Button size="s" variant="flat" addon={<Icon d={ICON.clock} />} disabled={state.busy} title={EXPIRED_HINT}
                  onClick={() => state.run(async () => onChange(await api.setState(m, 'expired'), m.userState))}>
                  Segna come scaduto
                </Button>
              )}
              <StatusText msg={send.msg ?? state.msg} />
            </Row>
          )}
        </Stack>
      </Grid.Item>
      {phone && bar}
    </CardBox>
  );
}

/** ViraUI's accordion makes no heading of a part's name, which screen readers go through a page by: it becomes one here */
const nameIt = (part: HTMLElement | null) => {
  part?.firstElementChild?.setAttribute('role', 'heading');
  part?.firstElementChild?.setAttribute('aria-level', '4');
};

/** A part that opens, with what it holds in short beside its name */
const Part = ({ value, icon, label, aside, box, children }: {
  value: string; icon: string; label: string; aside?: string; box?: RefObject<HTMLDivElement | null>; children: ReactNode;
}) => (
  <Accordion.Item value={value} border="all" ref={(part: HTMLDivElement | null) => {
    nameIt(part);
    if (box) box.current = part;
  }} trigger={(
    <Row wrap={false} render={<span />}>
      <Icon muted d={icon} />
      <Text weight="semibold">{label}{aside && <Text size="s" tone="muted" weight="regular"> · {aside}</Text>}</Text>
    </Row>
  )}>
    {children}
  </Accordion.Item>
);
