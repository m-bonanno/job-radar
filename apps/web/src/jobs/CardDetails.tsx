import { useContext, useEffect, useState } from 'react';
import { Button, ButtonLink } from '@viraui/react';
import { aggregatorOf, attributionOf } from '../../../../shared/sources.ts';
import { agencyAsk, COMPANY_WINDOW_DAYS, homeDistanceText, isAgencyPublisher, mapsSearchUrl, showDistance, usesTransit } from '../../../../shared/rules.ts';
import { api, type Match, type Profile } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { SOURCE_LABEL } from '../lib/constants.ts';
import { applyByText, openCheckTag } from '../lib/expiry.ts';
import { timeAgo } from '../lib/format.ts';
import { canExpire, moreReasons, travelOf, viaNote } from '../lib/matches.ts';
import { TransitContext } from '../lib/transit.ts';
import { leftOver } from '../lib/tripCost.ts';
import { canSendTo, TelegramContext } from '../lib/telegramReach.ts';
import { Commute } from './Commute.tsx';
import { ApplyPanel } from './ApplyPanel.tsx';
import { InterviewPanel } from './InterviewPanel.tsx';
import { CvForJobPanel } from './CvForJobPanel.tsx';
import { EXPIRED_HINT, type StateChange } from './CardActions.tsx';
import { JobChips, type ExtraFact } from './JobChips.tsx';
import { requirementRows } from '../lib/requirements.ts';
import { PlaceReport } from './PlaceReport.tsx';
import { PostingText } from './PostingText.tsx';
import { Reasons } from './Reasons.tsx';

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};

/** How far and how long, written out (the card has the short «~12 km» and one time at most) */
/** The last day to apply the posting states, always here: the card's tag may give its place to «Forse scaduto» */
function deadlineFact(m: Match, now: number): ExtraFact[] {
  const text = applyByText(m, now);
  return text ? [{ key: 'applyBy', label: 'Ultimo giorno per candidarti', value: text }] : [];
}

/** What the posting asks the person to have or be available for, and whether «Cosa hai» has it (#265) */
function requirementFacts(m: Match, profile: Profile): ExtraFact[] {
  const rows = requirementRows(m.asked, profile);
  return rows.length ? [{ key: 'requirements', label: 'Requisiti', value: rows.map((r) => r.text).join(' · ') }] : [];
}

function travelFacts(m: Match, profile: Profile): ExtraFact[] {
  const t = travelOf(m, profile);
  // «Quanto ti resta davvero» (#267): with a bus time it is there even when the distance isn't shown
  const left = leftOver(m, profile);
  const money: ExtraFact[] = left
    ? [{ key: 'left', label: 'Quanto ti resta', value: left.text, tip: { text: left.detail } }, { key: 'tripHours', label: 'Tempo di viaggio', value: `circa ${left.hours} ore al mese` }]
    : [];
  if (t.km === null) return money;
  return [
    { key: 'km', label: 'Distanza da casa', value: homeDistanceText(t.km, m) },
    ...(t.car !== null ? [{ key: 'car', label: 'In auto', value: `circa ${t.car} min, traffico e parcheggio esclusi` }] : []),
    ...(t.bike !== null ? [{ key: 'bike', label: 'In bici', value: `circa ${t.bike} min` }] : []),
    ...money,
  ];
}

/**
 * Where the posting comes from, when it was published or found, whether its site still lists it and whether it
 * reached Telegram: what the card's head said in small print before #248, now one line here. A source that asks for
 * a link back (Adzuna) has it on the card too
 */
function SourceLine({ m, now }: { m: Match; now: number }) {
  const label = SOURCE_LABEL[m.source] ?? m.source;
  const attribution = attributionOf(m.source);
  const site = m.source === 'manual' && /^https?:/.test(m.url) ? hostOf(m.url) : null;
  const checked = openCheckTag(m, now);
  const via = aggregatorOf(m.via);
  const note = viaNote(m);
  return (
    <>
    <p className="detail-source">
      Fonte:{' '}
      {attribution
        ? <a href={attribution.url} target="_blank" rel="noreferrer" title={attribution.text}>{label}<Icon d={ICON.external} /></a>
        : label}
      {via && `, da ${via}`}
      {site && ` · ${site}`}
      {' · '}{m.postedAt ? 'pubblicato' : 'trovato'} {timeAgo(m.postedAt ?? m.firstSeenAt, now)}
      {checked && ` · ${checked.title}`}
      {m.notifiedAt && <> · <Icon d={ICON.send} /> arrivato su Telegram</>}
    </p>
    {note && <p className="detail-source">{note}</p>}
    </>
  );
}

/**
 * Everything that is one click away, in reading order: all the reasons, the facts (with how far and how long), where
 * the posting comes from, the posting's own text, who the employer is, how to get there, the application; then the
 * secondary actions
 */
export function CardDetails(props: {
  id: string; m: Match; profile: Profile; track?: string; maps?: string; onChange: StateChange;
  /** The list's clock, to the minute */
  now: number;
  /**
   * The card's line over its buttons (FollowUp), when shown: it offers «Segna come scaduto», and with `apply` «Ho
   * inviato la candidatura», so they aren't here a second time
   */
  followUp?: { apply: boolean } | null;
  /** «Chiudi dettagli» at the end: on a phone the toggle at the top is a long way up */
  onClose?: () => void;
  /** Opened from «Preparati al colloquio» on the card: that part open and in view (#268) */
  prepare?: number;
}) {
  const transit = useContext(TransitContext);
  const { id, m, profile, track, maps, onChange, followUp, onClose } = props;
  const expire = canExpire(m) && !followUp;
  const bus = transit && usesTransit(profile);
  const telegram = canSendTo(useContext(TelegramContext), profile.notify);
  // Something placed that can be wrong: a workplace, the km the card shows, a bus time
  const placed = m.status === 'scored' && (m.workSource !== 'area' || showDistance(m, profile) || m.busMinutes !== null);
  const send = useAction(4000);
  const state = useAction(4000);
  const weeks = Math.round(COMPANY_WINDOW_DAYS / 7);
  // The list doesn't carry descriptions: load it when the panel opens (again once the job is scored,
  // the scorer may have fetched the full text meanwhile)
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
  // A posting dropped by the filters has no «Candidatura» box: «Ho inviato la candidatura» stays down here, unless
  // the card's line offers it
  const sentHere = m.status === 'filtered' && m.userState === 'new' && !followUp?.apply;

  return (
    <div className="card-details" id={id}>
      {moreReasons(m) && (
        <Reasons name={profile.name} pros={m.reasons} cons={m.redFlags} />
      )}

      {/* The kind of job only means something when the profile looks for more than one */}
      <JobChips m={m} track={m.status === 'scored' && profile.tracks.length > 1 ? track ?? 'Altro' : undefined}
        extra={[...deadlineFact(m, props.now), ...requirementFacts(m, profile), ...travelFacts(m, profile)]} minNet={profile.minNetMonthly} />

      <SourceLine m={m} now={props.now} />

      <PostingText text={description} excerpt={m.excerpt} />

      {m.status === 'scored' && (m.company || m.trustNotes.length > 0 || m.trust !== null) && (
        <section className="detail-box company" aria-label="Azienda">
          <h4>
            Azienda: {m.employer ?? 'non indicata'}
            {m.trust !== null && <span className="detail-aside">{' · '}Affidabilità {m.trust}/100</span>}
          </h4>
          {m.publisher && (
            <p className="muted">
              {isAgencyPublisher(m.publisher)
                ? `${m.employer
                  ? `Annuncio pubblicato dall'agenzia per il lavoro ${m.publisher} per conto dell'azienda`
                  : `L'annuncio non dice il nome dell'azienda${m.employerAbout ? ` (la descrive come «${m.employerAbout}»)` : ''}: lo pubblica l'agenzia per il lavoro ${m.publisher}`}. `
                  + `${agencyAsk(m.employer !== null).replace(/^c/, 'C')}.`
                : m.employer
                  ? `Annuncio pubblicato da ${m.publisher} per conto dell'azienda.`
                  : `L'annuncio non dice il nome dell'azienda${m.employerAbout ? ` (la descrive come «${m.employerAbout}»)` : ''}: lo pubblica ${m.publisher}, un'agenzia o un sito di annunci. Puoi chiedere il nome quando li contatti.`}
            </p>
          )}
          {m.companyAbout && <p>{m.companyAbout}</p>}
          {/* Where the summary comes from, as Brave's terms word their attribution («Powered by Brave» with the logo):
              here only, next to the search, not on the card where it looked like a mark of quality */}
          {m.companyBraveAt && m.employer && (
            <p className="muted brave-line">
              <img className="brave-mark" src="/brave.svg" alt="" /> Powered by Brave · cercata sul web il{' '}
              {new Date(m.companyBraveAt).toLocaleDateString('it-IT', { day: 'numeric', month: 'long' })}
            </p>
          )}
          {(m.companySite || m.companyWiki) && (
            <p className="company-links">
              {m.companySite && (
                <a href={m.companySite} target="_blank" rel="noreferrer"><Icon d={ICON.external} /> {hostOf(m.companySite)}</a>
              )}
              {m.companyWiki && (
                <a href={m.companyWiki} target="_blank" rel="noreferrer"><Icon d={ICON.external} /> Wikipedia</a>
              )}
            </p>
          )}
          {/* Not found on the map says nothing (most small businesses aren't there): only a found address is shown */}
          {m.companyAddress && (
            <p>Sede trovata su OpenStreetMap:{' '}
              <a href={mapsSearchUrl(m.companyAddress)} target="_blank" rel="noreferrer">{m.companyAddress}</a>
            </p>
          )}
          {/* Not on the map: the address its own website writes */}
          {m.workSource === 'site' && m.workAddress && (
            <p>Indirizzo sul sito dell'azienda:{' '}
              <a href={mapsSearchUrl(m.workAddress)} target="_blank" rel="noreferrer">{m.workAddress}</a>
            </p>
          )}
          {/* A chain: its shop nearest the place the posting names */}
          {m.workSource === 'branch' && m.workAddress && (
            <p>Punto vendita più vicino a {m.workArea ?? "la zona dell'annuncio"}, su OpenStreetMap:{' '}
              <a href={mapsSearchUrl(m.workAddress)} target="_blank" rel="noreferrer">{m.workAddress}</a>
            </p>
          )}
          {/* A publisher with many postings that never say for whom is «Sospetto»: the rules' note says so (judge.ts) */}
          {m.companyPostings > 1 && (
            <p className="muted">{m.companyPostings} annunci di {m.publisher ?? m.company} nelle ultime {weeks} settimane</p>
          )}
          {m.trustNotes.length > 0 && (
            <ul>{m.trustNotes.map((t, i) => <li key={i}>{t}</li>)}</ul>
          )}
        </section>
      )}

      {bus && <Commute m={m} profile={profile} onChange={onChange} />}

      {placed && <PlaceReport m={m} busShown={bus} onChange={onChange} />}

      {full && m.status !== 'filtered' && <ApplyPanel m={m} contacts={full.contacts} letter={full.letter} onChange={onChange} />}

      {(m.userState === 'saved' || m.userState === 'applied') && (
        <>
          <CvForJobPanel m={m} />
          <InterviewPanel m={m} profile={profile} interview={full?.interview} bus={bus} telegram={telegram} startOpen={props.prepare} />
        </>
      )}

      {(sentHere || expire || (telegram && m.status === 'scored' && m.userState !== 'expired') || maps) && (
        <div className="card-actions">
          {sentHere && (
            <Button size="s" variant="secondary" addon={<Icon d={ICON.check} />} disabled={state.busy}
              onClick={() => state.run(async () => onChange(await api.setState(m, 'applied'), m.userState))}>
              Ho inviato la candidatura
            </Button>
          )}
          {telegram && m.status === 'scored' && m.userState !== 'expired' && (
            <Button size="s" variant="secondary" addon={<Icon d={ICON.send} />} disabled={send.busy} title="Manda questo annuncio su Telegram"
              onClick={() => send.run(async () => {
                const r = await api.resend(m.profileId, { jobId: m.jobId });
                return r.alreadyThere ? 'Già su Telegram.' : 'Mandato su Telegram.';
              })}>
              {send.busy ? 'Invio…' : 'Manda su Telegram'}
            </Button>
          )}
          {maps && (
            <ButtonLink size="s" variant="secondary" addon={<Icon d={ICON.map} />} href={maps} target="_blank" rel="noreferrer">Mappa</ButtonLink>
          )}
          {expire && (
            <Button size="s" variant="secondary" addon={<Icon d={ICON.clock} />} disabled={state.busy} title={EXPIRED_HINT}
              onClick={() => state.run(async () => onChange(await api.setState(m, 'expired'), m.userState))}>
              Segna come scaduto
            </Button>
          )}
          <StatusText msg={send.msg ?? state.msg} />
        </div>
      )}

      {onClose && (
        <Button size="s" variant="flat" className="details-close" addon={<Icon d={ICON.chevron} />} addonPosition="end" aria-controls={id} onClick={onClose}>
          Chiudi dettagli
        </Button>
      )}
    </div>
  );
}
