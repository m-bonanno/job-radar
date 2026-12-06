import { attributionOf } from '../../../../shared/sources.ts';
import { refusedByCloud } from '../../../../shared/cloudAi.ts';
import { memo, useEffect, useId, useRef, useState } from 'react';
import {
  AGENCY_HINT, ASK_EMPLOYER, companyParts, DEFAULT_FOLLOW_UP_DAYS, homeDistanceText, isAgencyPublisher, jobMapsUrl, showDistance, travelMinutes, TRUST_LABEL, trustLevelOf, usesTransit, usesTravel,
} from '../../../../shared/rules.ts';
import type { Match, Profile } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { ScoreRing, scoreSpoken } from '../components/ScoreRing.tsx';
import { TechDetails } from '../components/Status.tsx';
import { SOURCE_LABEL } from '../lib/constants.ts';
import { deadlineTag, expiredTag, openCheckTag } from '../lib/expiry.ts';
import { clipWords, displayTitle, timeAgo } from '../lib/format.ts';
import { cardClock, cardRoles, deferredUntil, moreReasons, scoreErrorText } from '../lib/matches.ts';
import { tasteLine } from '../lib/rating.ts';
import { CardActions, type StateChange } from './CardActions.tsx';
import { ApplicationRow } from './ApplicationRow.tsx';
import { Tip } from '../components/Tip.tsx';
import { CardDetails } from './CardDetails.tsx';
import { JobFactLine } from './JobChips.tsx';
import { placeText, workTags } from '../lib/workTags.ts';
import { RateRow } from './RateRow.tsx';
import { Reasons } from './Reasons.tsx';

/** "www.subito.it" -> "subito.it", for the source of a job added by hand */
function siteOf(url: string): string | undefined {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return undefined;
  }
}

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
  /** The one card with the strong «Apri annuncio»: the list's first very good match */
  strong?: boolean;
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

/** Where the card's distance is measured to, for its tooltip */
function distanceTo(m: Match): string {
  if (m.workSource === 'branch') return `fino al punto vendita dell'azienda più vicino a ${m.workArea ?? 'la zona indicata'}`;
  if (m.distancePrecise) return "fino alla sede dell'azienda";
  if (m.workArea) return `fino al centro di ${m.workArea}, la zona che l'annuncio indica (non dice dove di preciso)`;
  return "fino al centro del paese (l'annuncio non dice dove di preciso)";
}

export const JobCard = memo(function JobCard(props: CardProps) {
  const { m, profile, onChange, onRated, onOpen, onFollowedUp, now, startOpen } = props;
  // What the profile's ratings did to the score (app only: not in the reasons Telegram shows)
  const fromRatings = m.status === 'scored' ? tasteLine(m, profile.name) : null;
  const [open, setOpen] = useState(startOpen ?? false);
  // The posting was opened from this card: «Segna come scaduto» comes next to «Apri annuncio» (it is always in the
  // details, so not twice while they are open)
  const [visited, setVisited] = useState(false);
  // The flag next to the km or the bus time: opens the details with «Posizione sbagliata?» ready
  const [reportSignal, setReportSignal] = useState(0);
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
  const track = profile.tracks.find((t) => t.id === m.track);
  const date = m.postedAt ?? m.firstSeenAt;
  const maps = jobMapsUrl(m);
  const hasMore = moreReasons(m);
  // "Da verificare" is most postings: only what stands out is shown on the card (all of it is in the details).
  // A suspicious posting says so under its score (ScoreRing), «Affidabile» and «Azienda non indicata» by the source
  const level = m.trust !== null ? trustLevelOf({ trust: m.trust, anonymous: m.anonymous }) : null;
  const roles = cardRoles(m.title, m.roles);
  const expired = expiredTag(m, now);
  const deadline = deadlineTag(m, now);
  // Whether its source still lists it (#240): «Forse scaduto» by the other tags, or «controllato 2 h fa» by its age
  const checked = openCheckTag(m, now);
  const deferred = deferredUntil(m, now)?.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  // Distance only where it means something (not the centre of Milano for someone living near it)
  const km = showDistance(m, profile) ? m.distanceKm : null;
  const distance = km !== null && (
    <Tip tabbable={false} key="km" text={`In linea d'aria da casa ${distanceTo(m)}: la strada da fare è più lunga.`}>
      {homeDistanceText(km, m)}
    </Tip>
  );
  // Rough times by car or bike, worked out here from the distance (the home position isn't sent anywhere)
  const carMin = km !== null && usesTravel(profile, 'car') ? travelMinutes(km, 'car') : null;
  const bikeMin = km !== null && usesTravel(profile, 'bike') ? travelMinutes(km, 'bike') : null;
  const car = carMin !== null && (
    <Tip tabbable={false} key="car" className="bus-time" text="Stima in auto dalla distanza in linea d'aria, traffico e parcheggio esclusi: controlla sulla mappa.">
      <Icon d={ICON.car} /> circa {carMin} min
    </Tip>
  );
  const bike = bikeMin !== null && carMin === null && (
    <Tip tabbable={false} key="bike" className="bus-time" text="Stima in bici dalla distanza in linea d'aria: controlla il percorso sulla mappa.">
      <Icon d={ICON.bike} /> circa {bikeMin} min
    </Tip>
  );
  // The district the posting names, else its town
  const centre = m.workArea ?? m.location?.split(/[,(]/)[0]?.trim() ?? 'quel paese';
  const bus = m.busMinutes !== null && usesTransit(profile) && (m.busWalk ? (
    <Tip tabbable={false} key="bus" className="bus-time" text={`A piedi da casa ${m.busApprox ? `al centro di ${centre}` : 'alla sede'}: con i mezzi pubblici non si fa prima. Il percorso è in Dettagli → Come arrivare.`}>
      <Icon d={ICON.walk} /> {m.busApprox ? 'circa ' : ''}{m.busMinutes} min a piedi
    </Tip>
  ) : (
    <Tip tabbable={false} key="bus" className="bus-time" text={m.busApprox
      ? `Con i mezzi pubblici fino al centro di ${centre}, con l'orario di lavoro abituale: l'annuncio non dice l'indirizzo, quindi è una stima.`
      : "Con i mezzi pubblici, da casa alla sede con l'orario di lavoro abituale. Il percorso è in Dettagli → Come arrivare."}>
      <Icon d={ICON.bus} /> {m.busApprox ? 'circa ' : ''}{m.busMinutes} min
    </Tip>
  ));
  // Who the employer is, in short, on its name (all of it, and where it comes from, in Dettagli → Azienda: Brave's
  // mark too, with the date of the search)
  const about = m.employer && m.companyAbout ? clipWords(m.companyAbout, 80) : null;
  // The employer, and who published the posting for it ("Azienda non indicata · tramite l'agenzia Adecco", #232):
  // what an agency means on its part. «Azienda non indicata» once: not when the trust tag above says it
  const { who, via } = companyParts(m, level === 'unnamed');
  const whoPart = who && (about ? <Tip tabbable={false} text={about}>{who}</Tip> : who);
  const viaPart = via && (
    <Tip tabbable={false} text={isAgencyPublisher(m.publisher)
      ? `${AGENCY_HINT}${m.employer ? ` Qui l'azienda è ${m.employer}.` : ''}`
      : m.employer
        ? `Annuncio pubblicato da ${m.publisher} per conto di ${m.employer}.`
        : `L'annuncio non dice il nome dell'azienda: lo pubblica ${m.publisher} (agenzia o sito di annunci) per suo conto.`}>
      <span className="via">{who ? '· ' : ''}{via}</span>
    </Tip>
  );
  const company = (whoPart || viaPart) && <span key="co">{whoPart}{whoPart && viaPart ? ' ' : ''}{viaPart}</span>;
  // How and where the job is done, and the posting's language, as fixed tags (#212); the location without what they say
  const tags = workTags(m);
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
        <div className="card-head">
          <h3 className="card-title">
            {/^https?:/.test(m.url) ? (
              <a href={m.url} target="_blank" rel="noreferrer" onClick={() => setVisited(true)} onAuxClick={() => setVisited(true)}>{displayTitle(m.title)}</a>
            ) : displayTitle(m.title)}
          </h3>
          {/* The score column, as screen readers hear it: after the title, where a move by headings lands (#166) */}
          <span className="sr-only">{scoreSpoken(m, now, props.noAi)}</span>
          <span className="card-meta">
            {expired && <span className="expired-tag" title={expired.title}>{expired.text}</span>}
            {deadline && <span className="deadline-tag" title={deadline.title}>{deadline.text}</span>}
            {checked?.gone && <span className="gone-tag" title={checked.title}>{checked.text}</span>}
            {props.isNew && <span className="new-tag">Nuovo</span>}
            {m.notifiedAt && (
              <span className="sent" title="Arrivato su Telegram"><Icon d={ICON.send} label="Arrivato su Telegram" /></span>
            )}
            {/* How serious the posting looks, with its source: off the buttons' line, which it made wrap (#161) */}
            {level === 'high' && (
              <Tip tabbable={false} align="end" title={`Affidabilità dell'annuncio: ${m.trust}/100`}
                text={m.trustNotes[0] ?? "Quanto l'annuncio sembra serio e concreto."} className="trust">
                <Icon d={ICON.shield} /> {TRUST_LABEL.high}
              </Tip>
            )}
            {level === 'unnamed' && (
              <Tip tabbable={false} align="end" title={`Affidabilità dell'annuncio: ${m.trust}/100`}
                text={`L'annuncio non dice per quale azienda è: ${ASK_EMPLOYER}.`} className="trust">
                <Icon d={ICON.building} /> {TRUST_LABEL.unnamed}
              </Tip>
            )}
            {attributionOf(m.source) ? (
              <a className="source-tag" href={attributionOf(m.source)!.url} target="_blank" rel="noreferrer" title={attributionOf(m.source)!.text}>
                {SOURCE_LABEL[m.source] ?? m.source}<Icon d={ICON.external} />
              </a>
            ) : (
              <span className="source-tag" title="Fonte dell'annuncio">
                {SOURCE_LABEL[m.source] ?? m.source}{m.source === 'manual' && siteOf(m.url) ? ` · ${siteOf(m.url)}` : ''}
              </span>
            )}
            <span aria-hidden="true">·</span>
            <time dateTime={date}>{timeAgo(date, now)}</time>
            {checked && !checked.gone && (
              <>
                <span aria-hidden="true">·</span>
                <span className="checked-at" title={checked.title}>{checked.text}</span>
              </>
            )}
          </span>
        </div>

        {/* Only when the title doesn't say the role already: all the roles are in «Dettagli» (#161) */}
        {roles.length > 0 && <p className="card-roles"><span className="sr-only">Ruoli: </span>{roles.join(' · ')}</p>}

        {(facts.length > 0 || tags.length > 0) && (
          <p className="card-facts">
            {facts.map((f, i) => <span key={i}>{i > 0 && <span className="sep" aria-hidden="true"> · </span>}{f}</span>)}
            {tags.map((t) => (
              <Tip key={t.key} tabbable={false} text={t.tip} className={`work-tag is-${t.key}`}>{t.text}</Tip>
            ))}
            {m.status === 'scored' && (distance || bus) && (
              <button type="button" className="place-flag" aria-label="Posizione sbagliata?" aria-controls={detailsId}
                title="Sede, km o tempo sbagliati? Segnalalo"
                onClick={() => {
                  if (!open) onOpen?.(m.jobId);
                  setOpen(true);
                  setReportSignal((n) => n + 1);
                }}>
                <Icon d={ICON.flag} />
              </button>
            )}
          </p>
        )}

        <JobFactLine m={m} />

        {m.userState === 'applied' && (
          <ApplicationRow m={m} followUpDays={profile.notify.followUpDays ?? DEFAULT_FOLLOW_UP_DAYS} onChange={onChange}
            onFollowedUp={onFollowedUp} />
        )}

        {/* With details open and more to say, the full list is shown there instead */}
        {m.status === 'scored' && (m.reasons.length > 0 || m.redFlags.length > 0) && !(open && hasMore) && (
          <Reasons name={profile.name} pros={m.reasons.slice(0, 1)} cons={m.redFlags.slice(0, 1)} />
        )}
        {fromRatings && <p className="card-note taste-note"><Icon d={ICON.star} /> {fromRatings}</p>}
        {m.status === 'filtered' && <p className="card-note">{m.filterReason}</p>}
        {m.status === 'pending' && !props.noAi && (
          <p className="card-note">
            {!deferred ? "L'AI sta per valutare questo annuncio…"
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

        <div className="card-footer">
          <CardActions m={m} onChange={onChange} strong={props.strong ?? false} visited={(visited || Boolean(checked?.gone)) && !open} onVisit={() => setVisited(true)} />
          {/* The stars on the actions' line, their «Perché?» panel on a line of its own under it (#161) */}
          <RateRow m={m} onChange={onRated ?? onChange} onState={onChange} />
          <button type="button" className="btn ghost details-toggle" aria-expanded={open} aria-controls={detailsId} ref={toggle}
            onClick={() => {
              if (!open) onOpen?.(m.jobId);
              // Opened again by hand: the report waits for its own link
              else setReportSignal(0);
              setOpen(!open);
            }}>
            Dettagli <Icon d={ICON.chevron} />
          </button>
        </div>

      </div>

      {/* Below the score and the body, the whole width of the card */}
      {open && (
        <CardDetails id={detailsId} m={m} profile={profile} track={track?.label} maps={maps} onChange={onChange} reportSignal={reportSignal}
          onClose={() => {
            closedFromEnd.current = true;
            setReportSignal(0);
            setOpen(false);
          }} />
      )}
    </li>
  );
}, sameCard);
