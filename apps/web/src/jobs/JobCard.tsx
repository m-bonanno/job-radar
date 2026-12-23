import { memo } from 'react';
import { DEFAULT_FOLLOW_UP_DAYS } from '../../../../shared/rules.ts';
import { attributionOf } from '../../../../shared/sources.ts';
import type { Match, Profile } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { ScoreRing, scoreSpoken } from '../components/ScoreRing.tsx';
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

/** What stops you first, on its own line (#248): closed, maybe closed, the last day to apply, «Nuovo» */
export function StatusLine({ m, now, isNew }: { m: Match; now: number; isNew: boolean }) {
  const status = statusTag(m, now, isNew);
  if (!status) return null;
  return (
    <p className="card-status">
      <span className={`status-tag is-${status.tone}`} title={status.title}>{status.text}</span>
      {status.deadline && (
        <>
          <span className="sr-only"> · </span>
          <span className={`status-tag is-${status.deadline.tone}`} title={status.deadline.title}>{status.deadline.text}</span>
        </>
      )}
      {status.alsoNew && <span className="sr-only"> · Nuovo</span>}
    </p>
  );
}

/** When it was published, after the link back that some sources ask for (Adzuna, ClicLavoro Veneto) */
export function CardMeta({ m, now }: { m: Match; now: number }) {
  const attribution = attributionOf(m.source);
  const date = m.postedAt ?? m.firstSeenAt;
  return (
    <span className="card-meta">
      {attribution && (
        <>
          <a className="source-tag" href={attribution.url} target="_blank" rel="noreferrer" title={attribution.text}>
            {SOURCE_LABEL[m.source] ?? m.source}<Icon d={ICON.external} />
          </a>
          <span aria-hidden="true">·</span>
        </>
      )}
      <time dateTime={date}>{timeAgo(date, now)}</time>
    </span>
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
  return (
    <li className={`card is-${m.status}`} data-job={m.jobId} data-open={open || undefined}>
      {/* First and on its own: a theme may lift it out of the card (a folder's tab), or draw its sign on it */}
      <ScoreRing m={m} now={now} noAi={noAi} />
      <div className="card-body">
        <div className="card-head">
          <h3 className="card-title">
            <button type="button" className="card-title-btn" aria-current={open || undefined} onClick={() => onOpen(m.jobId)}>
              <span className="card-title-text">{displayTitle(m.title)}</span>
            </button>
          </h3>
          {/* The score, as screen readers hear it: after the title, where a move by headings lands (#166) */}
          <span className="sr-only">{scoreSpoken(m, now, noAi)}</span>
          <CardMeta m={m} now={now} />
        </div>
        {sent && <p className="card-status"><span className={`status-tag is-${sent.tone}`}>{sent.text}</span></p>}
        <StatusLine m={m} now={now} isNew={isNew ?? false} />
        <WhoWhereLine m={m} profile={profile} />
        <JobFactLine m={m} profile={profile} />
        <div className="card-last">
          <div className="card-why">
            {note ? <p className="card-note">{note}</p>
              : m.status === 'scored' && <Reasons name={profile.name} pros={m.reasons.slice(0, 1)} cons={m.redFlags.slice(0, 1)} />}
          </div>
          <div className="card-footer">
            <CardActions m={m} onChange={onChange} onVisit={visit} form={beside ? 'icons' : 'list'} />
            <RateRow m={m} onChange={onRated} onState={onChange} onPicked={beside ? () => onOpen(m.jobId, true) : undefined} />
          </div>
        </div>
        {!(beside && open) && <FollowUp m={m} onChange={onChange} visited={visited} gone={Boolean(openCheckTag(m, now)?.gone)} />}
      </div>
    </li>
  );
}, sameCard);
