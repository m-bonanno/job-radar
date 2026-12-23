import { attributionOf, viaName } from '../../../../shared/sources.ts';
import { agencyAsk, COMPANY_WINDOW_DAYS, homeDistanceText, isAgencyPublisher, mapsSearchUrl } from '../../../../shared/rules.ts';
import type { Match, Profile } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { SOURCE_LABEL } from '../lib/constants.ts';
import { applyByText, openCheckTag } from '../lib/expiry.ts';
import { timeAgo } from '../lib/format.ts';
import { travelOf, viaNote } from '../lib/matches.ts';
import { leftOver } from '../lib/tripCost.ts';
import { JobChips, type ExtraFact } from './JobChips.tsx';
import { requirementRows } from '../lib/requirements.ts';

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};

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

/** How far and how long, written out (the card has the short «~12 km» and one time at most) */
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
  const via = viaName(m.via);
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

/** Every fact of the posting, then where it comes from */
export function PostingFacts({ m, profile, now }: { m: Match; profile: Profile; now: number }) {
  // The kind of job only means something when the profile looks for more than one
  const track = m.status === 'scored' && profile.tracks.length > 1 ? profile.tracks.find((t) => t.id === m.track)?.label ?? 'Altro' : undefined;
  return (
    <>
      <JobChips m={m} track={track} extra={[...deadlineFact(m, now), ...requirementFacts(m, profile), ...travelFacts(m, profile)]}
        minNet={profile.minNetMonthly} />
      <SourceLine m={m} now={now} />
    </>
  );
}

/** Who the employer is: who publishes for it, what is known of it and from where, what the checks noted */
export function CompanyBox({ m }: { m: Match }) {
  const weeks = Math.round(COMPANY_WINDOW_DAYS / 7);
  return (
    <div className="company">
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
      {(m.companySite || m.companyWiki || m.employer) && (
        <p className="company-links">
          {m.companySite && (
            <a href={m.companySite} target="_blank" rel="noreferrer"><Icon d={ICON.external} /> {hostOf(m.companySite)}</a>
          )}
          {m.companyWiki && (
            <a href={m.companyWiki} target="_blank" rel="noreferrer"><Icon d={ICON.external} /> Wikipedia</a>
          )}
          {/* A search, not Glassdoor's page: a company's name is often written differently there */}
          {m.employer && (
            <a href={`https://www.google.com/search?q=${encodeURIComponent(`${m.employer} recensioni Glassdoor`)}`} target="_blank" rel="noreferrer">
              <Icon d={ICON.external} /> Recensioni su Glassdoor
            </a>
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
    </div>
  );
}
