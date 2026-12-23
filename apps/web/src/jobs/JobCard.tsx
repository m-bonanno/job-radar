import { memo, type ComponentProps } from 'react';
import { Chip, ClampText, SROnly, Stack, Text, Title } from '@viraui/react';
import { DEFAULT_FOLLOW_UP_DAYS } from '../../../../shared/rules.ts';
import { attributionOf } from '../../../../shared/sources.ts';
import type { Match, Profile } from '../api.ts';
import { CardBox } from '../components/CardBox.tsx';
import { Icon, ICON } from '../components/Icon.tsx';
import { ScoreRing, scoreSpoken } from '../components/ScoreRing.tsx';
import { Row } from '../components/Section.tsx';
import { useOpened } from '../hooks/useOpened.ts';
import { SOURCE_LABEL } from '../lib/constants.ts';
import { displayTitle, timeAgo } from '../lib/format.ts';
import { applicationTag, cardClock, deferredUntil, scoreErrorText, statusTag } from '../lib/matches.ts';
import { openCheckTag } from '../lib/expiry.ts';
import { CardActions, FollowUp, type StateChange } from './CardActions.tsx';
import { JobFactLine } from './JobChips.tsx';
import { RateRow } from './RateRow.tsx';
import { Reasons } from './Reasons.tsx';
import { WhoWhereLine } from './WhoWhere.tsx';

interface CardProps {
  m: Match;
  profile: Profile;
  onChange: StateChange;
  /** A rating was saved («Ti piace?»): like onChange, but it is not «Non mi interessa» (no undo toast) */
  onRated: (m: Match) => void;
  /** Open it; `why`: with «Perché?» open, after the stars */
  onOpen: (jobId: string, why?: boolean) => void;
  isNew?: boolean;
  /** It is the open one: beside the list, or in the sheet over it */
  open: boolean;
  /** The open posting is beside the list (a wide screen): the card's buttons are icons, as they are in words there */
  beside: boolean;
  /** The list's clock, to the minute: "3 h fa" and the retry times follow it */
  now: number;
  /** The profile has no AI at all (#225): a posting not scored isn't waiting for one */
  noAi?: boolean;
}

/** A tick of the clock redraws only the cards whose time text changes (every other prop compared as memo does) */
function sameCard(a: CardProps, b: CardProps): boolean {
  const keys = Object.keys(b) as (keyof CardProps)[];
  if (Object.keys(a).length !== keys.length) return false;
  if (keys.some((k) => k !== 'now' && !Object.is(a[k], b[k]))) return false;
  return a.now === b.now || cardClock(a.m, a.now) === cardClock(b.m, b.now);
}

/** What needs you is amber, filled on the day itself; a posting no longer open, and an application on its way, an outline */
const StatusTag = ({ tone, ...chip }: { tone: 'attention' | 'urgent' | 'closed' } & Omit<ComponentProps<typeof Chip>, 'variant'>) => (
  <Chip variant={tone === 'closed' ? 'outline' : 'yellow'} className={`status-tag${tone === 'urgent' ? ' is-urgent' : ''}`} {...chip} />
);

/** What stops you first, on its own line (#248): closed, maybe closed, the last day to apply, «Nuovo» */
export function StatusLine({ m, now, isNew }: { m: Match; now: number; isNew: boolean }) {
  const status = statusTag(m, now, isNew);
  if (!status) return null;
  return (
    <Row>
      <StatusTag tone={status.tone} title={status.title}>{status.text}</StatusTag>
      {status.deadline && (
        <>
          <SROnly> · </SROnly>
          <StatusTag tone={status.deadline.tone} title={status.deadline.title}>{status.deadline.text}</StatusTag>
        </>
      )}
      {status.alsoNew && <SROnly> · Nuovo</SROnly>}
    </Row>
  );
}

/** When it was published, after the link back that some sources ask for (Adzuna, ClicLavoro Veneto) */
export function CardMeta({ m, now }: { m: Match; now: number }) {
  const attribution = attributionOf(m.source);
  const date = m.postedAt ?? m.firstSeenAt;
  return (
    <Row>
      {attribution && (
        <Chip variant="secondary" addon={<Icon d={ICON.external} />} addonPosition="end" className="source-tag" title={attribution.text}
          render={<a href={attribution.url} target="_blank" rel="noreferrer" />}>
          {SOURCE_LABEL[m.source] ?? m.source}
        </Chip>
      )}
      <Text size="s" tone="muted" render={<time dateTime={date} />}>{timeAgo(date, now)}</Text>
    </Row>
  );
}

/** Why there is no score yet, or why the posting was left out */
export function noScoreNote(m: Match, now: number, noAi?: boolean): string | null {
  if (m.status === 'filtered') return m.filterReason;
  if (m.status === 'error') return scoreErrorText(m);
  if (m.status !== 'pending' || noAi) return null;
  const deferred = deferredUntil(m, now)?.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  if (!deferred) return "In valutazione: l'AI sta per leggerlo.";
  return m.source === 'linkedin' ? `In attesa della descrizione da LinkedIn: riprovo alle ${deferred}` : `In attesa: riprovo alle ${deferred}`;
}

/**
 * A posting in the list: the score, the title (it opens the posting, and the whole card is its button), who and where,
 * the pay, the AI's first reason and first warning; then what to do without opening it. Everything else is in the open posting (Posting)
 */
export const JobCard = memo(function JobCard({ m, profile, onChange, onRated, onOpen, isNew, open, beside, now, noAi }: CardProps) {
  const note = noScoreNote(m, now, noAi);
  // Its page was opened from here: «Hai mandato il CV?», unless the open posting asks it
  const [visited, visit] = useOpened(m);
  const sent = applicationTag(m, profile.notify.followUpDays ?? DEFAULT_FOLLOW_UP_DAYS, now);
  // Left out by the filters, or not scored for an error
  const quiet = m.status === 'filtered' || m.status === 'error';
  return (
    <CardBox quiet={quiet} render={<li data-job={m.jobId} data-open={open || undefined} />}>
      {/* First and on its own: a theme may lift it out of the card (a folder's tab), or draw its sign on it */}
      <ScoreRing m={m} now={now} noAi={noAi} />
      <Stack rowGap="m" hPadding="m" vPadding={['m', beside ? 'm' : 's']} minWidth="0" className="card-body">
        <Stack rowGap="s">
          <Row columnGap="m" vAlign="baseline">
            <Title size="6" weight={600} lineHeight="s" trim={false} tone={quiet ? 'muted' : undefined} render={<h3 className="card-title" />}>
              <button type="button" className="card-title-btn" aria-current={open || undefined} onClick={() => onOpen(m.jobId)}>
                <ClampText rows={2} className="card-title-text">{displayTitle(m.title)}</ClampText>
              </button>
            </Title>
            {/* The score, as screen readers hear it: after the title, where a move by headings lands (#166) */}
            <SROnly>{scoreSpoken(m, now, noAi)}</SROnly>
            <CardMeta m={m} now={now} />
          </Row>
          {sent && <Row><StatusTag tone={sent.tone}>{sent.text}</StatusTag></Row>}
          <StatusLine m={m} now={now} isNew={isNew ?? false} />
          <WhoWhereLine m={m} profile={profile} />
          <JobFactLine m={m} profile={profile} />
        </Stack>
        <Stack rowGap="s" className="card-last">
          {note ? <Text size="s" tone="muted" render={<p />}>{note}</Text>
            : m.status === 'scored' && <Reasons brief name={profile.name} pros={m.reasons.slice(0, 1)} cons={m.redFlags.slice(0, 1)} />}
          <div className="card-footer">
            <RateRow m={m} at="card" onChange={onRated} onState={onChange} onPicked={beside ? () => onOpen(m.jobId, true) : undefined}>
              <Row columnGap={beside ? '2xs' : 's'}>
                <CardActions m={m} onChange={onChange} onVisit={visit} form={beside ? 'icons' : 'list'} />
              </Row>
            </RateRow>
          </div>
        </Stack>
        {!(beside && open) && <FollowUp m={m} onChange={onChange} visited={visited} gone={Boolean(openCheckTag(m, now)?.gone)} />}
      </Stack>
    </CardBox>
  );
}, sameCard);
