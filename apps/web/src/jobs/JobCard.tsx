import { attributionOf } from '../../../../shared/sources.ts';
import { refusedByCloud } from '../../../../shared/cloudAi.ts';
import { memo, useEffect, useId, useRef, useState } from 'react';
import { Button } from '@viraui/react';
import {
  agencyHint, ASK_EMPLOYER, DEFAULT_FOLLOW_UP_DAYS, isAgencyPublisher, jobMapsUrl, trustLevelOf,
} from '../../../../shared/rules.ts';
import type { Match, Profile } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { ScoreRing, scoreSpoken } from '../components/ScoreRing.tsx';
import { TechDetails } from '../components/Status.tsx';
import { SOURCE_LABEL } from '../lib/constants.ts';
import { openCheckTag } from '../lib/expiry.ts';
import { clipWords, displayTitle, timeAgo } from '../lib/format.ts';
import {
  cardClock, cardCompany, deferredUntil, distanceShort, distanceTip, followUpLine, moreReasons, scoreErrorText, statusTag, travelOf,
} from '../lib/matches.ts';
import { tasteLine } from '../lib/rating.ts';
import { markOpened, wasOpened } from '../lib/visits.ts';
import { CardActions, FollowUp, type StateChange } from './CardActions.tsx';
import { ApplicationRow } from './ApplicationRow.tsx';
import { Tip } from '../components/Tip.tsx';
import { CardDetails } from './CardDetails.tsx';
import { JobFactLine } from './JobChips.tsx';
import { leftOver } from '../lib/tripCost.ts';
import { missingOnCard } from '../lib/requirements.ts';
import { placeText, workTags } from '../lib/workTags.ts';
import { RateRow } from './RateRow.tsx';
import { Reasons } from './Reasons.tsx';

/**
 * A heart for «Dai tuoi voti: …», what the ratings taught the AI: the star is only the one you give (#248). Feather's
 * «heart» (MIT), drawn like the other icons
 */
const TASTE_ICON = 'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.6 1-1.1a5.5 5.5 0 0 0 0-7.8z';

interface CardProps {
  m: Match;
  profile: Profile;
  onChange: StateChange;
  /** A rating was saved («Ti piace?»): like onChange, but it is not «Non mi interessa» (no undo toast) */
  onRated?: (m: Match) => void;
  isNew?: boolean;
  onOpen?: (jobId: string) => void;
  /** An application was followed up or put off from its nudge («Ho sollecitato», «Ricordamelo…») */
  onFollowedUp?: (jobId: string) => void;
  /** The list's clock, to the minute: "3 h fa" and the retry times follow it */
  now: number;
  /** Details open from the start (the screenshot view's ?open=) */
  startOpen?: boolean;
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

/**
 * A posting's card, in three fixed bands (#248): what decides (the title, which opens «Dettagli», one status tag, who
 * and where, the pay), why (the AI's first reason and first warning), what to do (a line once the posting was opened,
 * then the buttons, the stars and «Dettagli»). Everything else is one click away in «Dettagli»: the source and when it
 * was last seen, Telegram, all the roles, the experience asked, every way of getting there.
 */
export const JobCard = memo(function JobCard(props: CardProps) {
  const { m, profile, onChange, onRated, onOpen, onFollowedUp, now, startOpen } = props;
  // What the profile's ratings did to the score (app only: not in the reasons Telegram shows)
  const fromRatings = m.status === 'scored' ? tasteLine(m, profile.name) : null;
  const [open, setOpen] = useState(startOpen ?? false);
  // «Preparati al colloquio» pressed (a count: pressed again, it comes into view again)
  const [prepare, setPrepare] = useState(0);
  // The posting was opened from this card, now or before in this browser: the line «Hai mandato il CV?» comes over
  // the buttons, and stays
  const [visited, setVisited] = useState(() => wasOpened(m.profileId, m.jobId));
  const visit = () => {
    setVisited(true);
    markOpened(m.profileId, m.jobId);
  };
  const detailsId = useId();
  // «Chiudi dettagli» at the end of the details: once they fold, the card's head comes back into view with the
  // focus on «Dettagli» (the button pressed is gone)
  const card = useRef<HTMLLIElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const closedFromEnd = useRef(false);
  useEffect(() => {
    if (open || !closedFromEnd.current) return;
    closedFromEnd.current = false;
    toggle.current?.focus({ preventScroll: true });
    card.current?.scrollIntoView({ block: 'nearest' });
  }, [open]);
  // The title and «Dettagli» both open and close the details
  const flip = () => {
    if (!open) onOpen?.(m.jobId);
    setOpen(!open);
  };
  const track = profile.tracks.find((t) => t.id === m.track);
  const date = m.postedAt ?? m.firstSeenAt;
  const maps = jobMapsUrl(m);
  const hasMore = moreReasons(m);
  // «Azienda non indicata» from a publisher that may not keep it quiet: the company line says what to ask. The other
  // trust levels are under the score (ScoreRing), «Da verificare» nowhere: it is most postings
  const unnamed = m.trust !== null && trustLevelOf({ trust: m.trust, anonymous: m.anonymous }) === 'unnamed';
  const status = statusTag(m, now, props.isNew ?? false);
  // Its source no longer finds it (#240): «Forse scaduto» under the title, and the line over the buttons says what to do
  const gone = Boolean(openCheckTag(m, now)?.gone);
  const followUp = followUpLine(m, visited, gone);
  const deferred = deferredUntil(m, now)?.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  const attribution = attributionOf(m.source);

  // How far and how long: the short km, then one time (by bus when shown, else by car, else by bike); the rest is
  // in «Dettagli». Every tooltip of the card has the dotted underline (#248)
  const travel = travelOf(m, profile);
  const distance = travel.km !== null && (
    <Tip tabbable={false} key="km" className="underlined" text={distanceTip(travel.km, m)}>{distanceShort(travel.km, m)}</Tip>
  );
  const car = travel.car !== null && !travel.bus && (
    <Tip tabbable={false} key="car" className="bus-time underlined" text="Stima in auto dalla distanza in linea d'aria, traffico e parcheggio esclusi: controlla sulla mappa.">
      <Icon d={ICON.car} /> circa {travel.car} min
    </Tip>
  );
  const bike = travel.bike !== null && travel.car === null && !travel.bus && (
    <Tip tabbable={false} key="bike" className="bus-time underlined" text="Stima in bici dalla distanza in linea d'aria: controlla il percorso sulla mappa.">
      <Icon d={ICON.bike} /> circa {travel.bike} min
    </Tip>
  );
  // The district the posting names, else its town
  const centre = m.workArea ?? m.location?.split(/[,(]/)[0]?.trim() ?? 'quel paese';
  const bus = travel.bus && (m.busWalk ? (
    <Tip tabbable={false} key="bus" className="bus-time underlined" text={`A piedi da casa ${m.busApprox ? `al centro di ${centre}` : 'alla sede'}: con i mezzi pubblici non si fa prima. Il percorso è in Dettagli → Come arrivare.`}>
      <Icon d={ICON.walk} /> {m.busApprox ? 'circa ' : ''}{m.busMinutes} min a piedi
    </Tip>
  ) : (
    <Tip tabbable={false} key="bus" className="bus-time underlined" text={m.busApprox
      ? `Con i mezzi pubblici fino al centro di ${centre}, con l'orario di lavoro abituale: l'annuncio non dice l'indirizzo, quindi è una stima.`
      : "Con i mezzi pubblici, da casa alla sede con l'orario di lavoro abituale. Il percorso è in Dettagli → Come arrivare."}>
      <Icon d={ICON.bus} /> {m.busApprox ? 'circa ' : ''}{m.busMinutes} min
    </Tip>
  ));
  // Who the employer is, in short, on its name (all of it, and where it comes from, in Dettagli → Azienda: Brave's
  // mark too, with the date of the search)
  const about = m.employer && m.companyAbout ? clipWords(m.companyAbout, 80) : null;
  // The employer, and who published the posting for it: «Azienda non indicata · tramite l'agenzia Adecco» (#232),
  // with what to ask in the tooltips. Said once, here (#248), whenever the posting doesn't name the employer
  const { who, via, about: said } = cardCompany(m);
  // A publisher that may not keep the name quiet: what to ask, in the tooltip and, for screen readers, in the line
  const ask = unnamed && !m.employer ? `${ASK_EMPLOYER.charAt(0).toUpperCase()}${ASK_EMPLOYER.slice(1)}.` : null;
  const whoTip = about ?? ([said && `L'annuncio dice: «${said}».`, ask].filter(Boolean).join(' ') || null);
  const whoText = <>{who}{ask && <span className="sr-only">: {ASK_EMPLOYER}</span>}</>;
  const whoPart = who && (whoTip ? <Tip tabbable={false} className="underlined" text={whoTip}>{whoText}</Tip> : whoText);
  const viaPart = via && (
    <Tip tabbable={false} className="underlined" text={isAgencyPublisher(m.publisher)
      ? agencyHint(m.employer)
      : m.employer
        ? `Annuncio pubblicato da ${m.publisher} per conto di ${m.employer}.`
        : `L'annuncio non dice il nome dell'azienda: lo pubblica ${m.publisher} (agenzia o sito di annunci) per suo conto.`}>
      <span className="via">{via}</span>
    </Tip>
  );
  const company = (whoPart || viaPart) && <span key="co">{whoPart}{whoPart && viaPart ? ' · ' : ''}{viaPart}</span>;
  // How and where the job is done, and the posting's language, as fixed tags (#212); the location without what they say
  const tags = workTags(m);
  // A must the posting asks that «Cosa hai» lacks (#265): amber, never hidden
  const missing = missingOnCard(m.asked, profile);
  const place = placeText(m.location, tags);
  const facts = [
    company,
    place && (maps
      ? <a key="loc" href={maps} target="_blank" rel="noreferrer" title="Apri in Google Maps">{place}</a>
      : place),
    distance,
    car,
    bike,
    bus,
  ].filter(Boolean);

  return (
    <li className={`card is-${m.status}`} data-job={m.jobId} ref={card}>
      <ScoreRing m={m} now={now} noAi={props.noAi} />
      <div className="card-body">
        {/* What decides */}
        <div className="card-head">
          {/* The title opens the details, as a title does in a list: «Apri annuncio» is the one way out to the posting */}
          <h3 className="card-title">
            <button type="button" className="card-title-btn" aria-expanded={open} aria-controls={detailsId} onClick={flip}>
              <span className="card-title-text">{displayTitle(m.title)}</span>
            </button>
          </h3>
          {/* The score column, as screen readers hear it: after the title, where a move by headings lands (#166) */}
          <span className="sr-only">{scoreSpoken(m, now, props.noAi)}</span>
          <span className="card-meta">
            {/* A source whose terms ask for a link back (Adzuna, ClicLavoro Veneto) has it on the card; every other
                one is named in «Dettagli» */}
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
        </div>

        {/* What stops you first, on its own line (#248): closed, maybe closed (with the last day to apply, if any),
            the last day to apply, «Nuovo» */}
        {status && (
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
        )}

        {(facts.length > 0 || tags.length > 0 || missing) && (
          <p className="card-facts">
            {facts.map((f, i) => <span key={i}>{i > 0 && <span className="sep" aria-hidden="true"> · </span>}{f}</span>)}
            {tags.map((t) => (
              <Tip key={t.key} tabbable={false} text={t.tip} className={`work-tag is-${t.key}`}>{t.text}</Tip>
            ))}
            {missing && <Tip tabbable={false} text={missing.tip} className="work-tag is-missing">{missing.short}</Tip>}
          </p>
        )}

        <JobFactLine m={m} minNet={profile.minNetMonthly} left={leftOver(m, profile)} />

        {m.userState === 'applied' && (
          <ApplicationRow m={m} followUpDays={profile.notify.followUpDays ?? DEFAULT_FOLLOW_UP_DAYS} onChange={onChange}
            onFollowedUp={onFollowedUp} onPrepare={() => {
              setOpen(true);
              setPrepare((n) => n + 1);
            }} />
        )}

        {/* Why: with details open and more to say, the full list is shown there instead */}
        {m.status === 'scored' && (m.reasons.length > 0 || m.redFlags.length > 0) && !(open && hasMore) && (
          <Reasons name={profile.name} pros={m.reasons.slice(0, 1)} cons={m.redFlags.slice(0, 1)} />
        )}
        {fromRatings && <p className="card-note taste-note"><Icon d={TASTE_ICON} /> {fromRatings}</p>}
        {m.status === 'filtered' && <p className="card-note">{m.filterReason}</p>}
        {m.status === 'pending' && !props.noAi && (
          <p className="card-note">
            {!deferred ? "In valutazione: l'AI sta per leggerlo."
              : m.source === 'linkedin' ? `In attesa della descrizione da LinkedIn: riprovo alle ${deferred}`
              : `In attesa: riprovo alle ${deferred}`}
          </p>
        )}
        {m.status === 'error' && (
          <div className="card-note bad">
            <p>{scoreErrorText(m)}</p>
            {m.error && !refusedByCloud(m.error) && <TechDetails text={m.error} />}
          </div>
        )}

        {/* What to do */}
        <FollowUp m={m} onChange={onChange} visited={visited} gone={gone} />
        <div className="card-footer">
          <CardActions m={m} onChange={onChange} onVisit={visit} />
          {/* The stars on the actions' line, their «Perché?» panel on a line of its own under it (#161) */}
          <RateRow m={m} onChange={onRated ?? onChange} onState={onChange} />
          <Button size="s" variant="flat" className="details-toggle" addon={<Icon d={ICON.chevron} />} addonPosition="end" aria-expanded={open} aria-controls={detailsId} ref={toggle}
            onClick={flip}>
            Dettagli
          </Button>
        </div>

      </div>

      {/* Below the score and the body, the whole width of the card */}
      {open && (
        <CardDetails id={detailsId} m={m} profile={profile} track={track?.label} maps={maps} onChange={onChange} now={now}
          followUp={followUp} prepare={prepare > 0 ? prepare : undefined}
          onClose={() => {
            closedFromEnd.current = true;
            setOpen(false);
          }} />
      )}
    </li>
  );
}, sameCard);
