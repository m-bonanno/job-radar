// Thresholds and helpers shared by the server (filters, Telegram) and the web UI (labels, colours)

import type {
  AppStage, Application, ArchiveBucket, Bucket, Commute, FilterKind, FilterResult, HomePrecision, JobFacts, Language, ListSort, Match,
  PostingLanguage, QuickFilter, RatingReason, Shift, TransitDay,
} from './types.ts';
import { ALBO_AGENCIES } from './agencies.ts';
import { LANGUAGE_NAME, LANGUAGES, writtenPay } from './pay.ts';

export type Level = 'high' | 'mid' | 'low';

/** Trust below this: the posting shows real warning signs, it looks lead-gen or scam-like (hidden, never sent) */
export const TRUST_MIN = 40;
/** Trust from this up: the posting looks genuine */
export const TRUST_HIGH = 70;

export const trustLevel = (trust: number): Level => (trust >= TRUST_HIGH ? 'high' : trust >= TRUST_MIN ? 'mid' : 'low');

/**
 * The trust level a posting is shown with: by its trust, but «Azienda non indicata» ('unnamed') instead of «Da
 * verificare» when the rules found the employer left unnamed by a publisher that may not do so (judge.ts). Only
 * a name is missing there: it is shown and sent like the others, with a reminder to ask for the name. Below
 * TRUST_MIN it is «Sospetto» whatever else.
 */
export type TrustLevel = Level | 'unnamed';
export const trustLevelOf = (m: { trust: number; anonymous?: boolean }): TrustLevel =>
  (m.anonymous && m.trust >= TRUST_MIN ? 'unnamed' : trustLevel(m.trust));
/** Short label for a posting's trust level (UI) */
export const TRUST_LABEL: Record<TrustLevel, string> = {
  high: 'Affidabile', mid: 'Da verificare', unnamed: 'Azienda non indicata', low: 'Sospetto',
};
/** Adjective for "Affidabilità ..." (Telegram messages) */
export const TRUST_ADJECTIVE: Record<Level, string> = { high: 'alta', mid: 'media', low: 'bassa' };
/** What to do with a posting that doesn't say who hires (card and Telegram) */
export const ASK_EMPLOYER = "chiedi il nome dell'azienda prima di mandare il CV";

/** Score from this up: a great fit */
export const SCORE_GREAT = 75;
/** Score from this up: worth a look */
export const SCORE_OK = 50;

export const scoreLevel = (score: number): Level => (score >= SCORE_GREAT ? 'high' : score >= SCORE_OK ? 'mid' : 'low');
/** The score in words, for people who don't read "72/100" (it describes the job, "annuncio") */
export const SCORE_LABEL: Record<Level, string> = { high: 'Molto adatto', mid: 'Adatto', low: 'Poco adatto' };

/** Max jobs sent by one "resend the best" request */
export const RESEND_MAX = 15;
/** Seconds between two Telegram messages (Telegram allows ~20 per minute in a channel) */
export const RESEND_SPACING_S = 3;
/** Without any AI (#225) the daily summary lists at most this many postings: nothing sorts them by fit */
export const DIGEST_NO_AI_MAX = 8;
/** Local hour from which a day without alerts gets one line saying so (a message per job, not a daily summary) */
export const QUIET_DAY_HOUR = 20;
/** Something arrives on Telegram every day: told where alerts are set up and in the test message */
export const SILENCE_HINT =
  "Se per un giorno intero non arriva niente, il radar è fermo o il computer dove gira era spento: controlla che sia acceso, o avvisa chi gestisce Job Radar.";
/** Window for counting other postings by the same company */
export const COMPANY_WINDOW_DAYS = 21;

/** Days a job stays in "Da vedere" before moving to the archive (unless saved or acted on) */
export const INBOX_DAYS = 21;

/** UI_PASSWORD's least length when other devices reach Job Radar with it (shorter: a step in Stato, #168) */
export const UI_PASSWORD_MIN = 10;
/** Jobs first seen before this (ISO) are in the archive's "Più vecchi" list, not in "Da vedere" */
export const inboxCutoff = (now: number): string => new Date(now - INBOX_DAYS * 86_400_000).toISOString();
/** The archive's lists, paged by the server */
export const ARCHIVE_BUCKETS: readonly ArchiveBucket[] = ['hidden', 'expired', 'old', 'filtered'];
/** Every list, in the order the header's search shows them */
export const BUCKETS: readonly Bucket[] = ['inbox', 'saved', 'applied', ...ARCHIVE_BUCKETS];

/** Town or district of a job: the first part of its location ("Rho, Lombardia, Italia" -> "Rho") */
export function placeName(location: string | null): string {
  const first = (location ?? '').split(/[,(]/)[0]!.trim();
  return first || 'Non indicata';
}

/**
 * A source's place without stray separators (#238): «Milano,» → «Milano», «Da remoto · ,» → «Da remoto»,
 * «Rho, , Lombardia» → «Rho, Lombardia»; null when no letter or digit is left (a lone comma)
 */
export function cleanPlace(location: string | null | undefined): string | null {
  const parts = (location ?? '').replace(/\s+/g, ' ').split(' · ')
    .map((p) => p.replace(/\s*,(?:\s*,)+/g, ',').replace(/^[\s,;:·|/–-]+|[\s,;:·|/–-]+$/g, ''))
    .filter((p) => /[\p{L}\p{N}]/u.test(p));
  return parts.join(' · ') || null;
}

/** Written with or without its accent, as people type it */
const ACCENTED: Record<string, string> = { a: '[aàá]', e: '[eèé]', i: '[iìí]', o: '[oòó]', u: '[uùú]' };

/**
 * The header's search for the words typed, all of them in any order: 2 when the title, who publishes, who hires and the
 * place have them, 1 when it takes the posting's text too, 0 when some is nowhere. A long word goes without its last
 * vowel («magazzino» finds «Magazziniere», «impiegata» «Impiegato/a»); in the text only from the start of a word, or
 * «Rho» would find «through»
 */
export function searcher(typed: string): (m: {
  title: string; company: string | null; employer: string | null; employerAbout: string | null; location: string | null;
}, text?: string | null) => 0 | 1 | 2 {
  const words = plain(typed).split(' ').filter(Boolean).map((w) => {
    const root = w.length >= 6 ? w.replace(/[aeiou]$/, '') : w;
    return { root, inText: new RegExp(`(?<![\\p{L}\\p{N}])${root.replace(/[aeiou]/g, (v) => ACCENTED[v]!)}`, 'iu') };
  });
  return (m, text) => {
    const head = plain([m.title, m.company, m.employer, m.employerAbout, m.location].join(' '));
    const missing = words.filter((w) => !head.includes(w.root));
    if (missing.length === 0) return words.length > 0 ? 2 : 0;
    return text && missing.every((w) => w.inText.test(text)) ? 1 : 0;
  };
}

// ---- the quick filters ------------------------------------------------------------------------
// One definition for the lists the web UI filters and the archive the server pages: db/functions.ts works out
// these fields from the columns as the match view does, and asks the same questions in SQL

/** The workplace's address is known (typed by the user, found on the map, written in the posting), not just the area */
export const hasAddress = (m: Pick<Match, 'workAddress' | 'workSource'>) => m.workAddress !== null && m.workSource !== 'area';
/** The posting names the employer (employerOf): not one by a recruiter that keeps it anonymous, nor an agency read as it */
export const namesEmployer = (m: Pick<Match, 'employer'>) => m.employer !== null;
/** The posting writes the pay (Match.pay is then not estimated from the CCNL) */
export const writesPay = (m: Pick<Match, 'salary' | 'facts'>) => writtenPay(m) !== null;
/** You gave the posting stars with «Ti piace?» (hidden with «Non mi interessa» alone is no stars) */
export const hasStars = (m: Pick<Match, 'rating'>) => (m.rating?.stars ?? null) !== null;
/** The AI scored the posting and you haven't given it stars yet: rating it teaches the AI */
export const toRate = (m: Pick<Match, 'status' | 'rating'>) => m.status === 'scored' && !hasStars(m);

/** The orders of the lists, as the sort menu words them (the first is the default) */
export const SORT_LABEL: Record<ListSort, string> = {
  score: 'Più adatti prima',
  recent: 'Più recenti prima',
  pay: 'Stipendio più alto prima',
  near: 'Più vicini prima',
  stars: 'Più stelle prima',
};
export const SORTS = Object.keys(SORT_LABEL) as ListSort[];

/** The quick filters, in the order of their buttons above the list */
export const QUICK_FILTERS: readonly QuickFilter[] = ['address', 'employer', 'pay', 'rated', 'unrated'];
export const QUICK_FILTER_TEST: Record<QuickFilter, (m: Match) => boolean> = {
  address: hasAddress, employer: namesEmployer, pay: writesPay, rated: hasStars, unrated: toRate,
};
/** What the posting says, then your stars (#248): the same words as the stars' «Ti piace?» on the cards */
export const QUICK_FILTER_LABEL: Record<QuickFilter, string> = {
  address: 'Indirizzo preciso', employer: 'Nome azienda', pay: 'Stipendio indicato', rated: 'Con stelle', unrated: 'Senza stelle',
};
/** What each one keeps, in a sentence (the button's tooltip) */
export const QUICK_FILTER_HINT: Record<QuickFilter, string> = {
  address: "Solo gli annunci con l'indirizzo del posto di lavoro (scritto da te, trovato sulla mappa o nell'annuncio), non solo il paese",
  employer: "Solo gli annunci che dicono il nome dell'azienda che assume",
  pay: 'Solo gli annunci che scrivono lo stipendio, non quelli con la stima dal contratto nazionale',
  rated: 'Solo gli annunci a cui hai dato le stelle con «Ti piace?»',
  unrated: "Solo gli annunci già valutati dall'AI a cui non hai ancora dato le stelle: votarli insegna all'AI cosa cerchi",
};

/** Quick filters that can't be on together: turning one on turns the other off */
export const QUICK_FILTER_EXCLUDES: Partial<Record<QuickFilter, QuickFilter>> = { rated: 'unrated', unrated: 'rated' };

/** The quick filters on after a click on one (kept in the order of the buttons: the same filters, the same request) */
export function toggleQuick(on: readonly QuickFilter[], k: QuickFilter): QuickFilter[] {
  const next = on.includes(k) ? on.filter((x) => x !== k) : [...on.filter((x) => x !== QUICK_FILTER_EXCLUDES[k]), k];
  return QUICK_FILTERS.filter((x) => next.includes(x));
}

/**
 * The quick filters that count with `k` in its button's number: the ones on, but not the one `k` would turn off
 * («Senza stelle» counts what it would show, even while «Con stelle» is on)
 */
export const quickWith = (on: readonly QuickFilter[], k: QuickFilter): QuickFilter[] =>
  [...on.filter((x) => x !== QUICK_FILTER_EXCLUDES[k]), k];

/** Passes every quick filter that is on */
export const passesQuick = (m: Match, on: readonly QuickFilter[]) => on.every((k) => QUICK_FILTER_TEST[k](m));

// The card tags as filters (#223), in «Filtri»: how the job is done, where, and the languages. One rule for the web
// lists and the archive (the jr_work SQL function), so the two can't drift.

/** «Come si lavora»: one mode, remote or hybrid, or on site (most postings don't say: they count as on site) */
export type ModeFilter = 'all' | 'remoto' | 'ibrido' | 'flessibile' | 'sede';
export const MODE_FILTER_LABEL: Record<ModeFilter, string> = {
  all: 'Tutti', remoto: 'Da remoto', ibrido: 'Ibrido', flessibile: 'Da remoto o ibrido', sede: 'In sede (o non detto)',
};
export const MODE_FILTERS = Object.keys(MODE_FILTER_LABEL) as ModeFilter[];

/** «Paese»: abroad takes in a remote job open to all Europe or the whole world (the employer may be anywhere) */
export type CountryFilter = 'all' | 'italia' | 'estero';
export const COUNTRY_FILTER_LABEL: Record<CountryFilter, string> = {
  all: "In Italia e all'estero", italia: 'In Italia', estero: "All'estero",
};
export const COUNTRY_FILTERS = Object.keys(COUNTRY_FILTER_LABEL) as CountryFilter[];

/**
 * «Lingue»: only Italian (written in Italian, asking for no other language: a welcome one is fine), or one language
 * (written in it, or asking for it, required or welcome)
 */
export type LanguageFilter = 'all' | 'italiano' | Exclude<Language, 'it'>;
export const LANGUAGE_FILTERS: readonly LanguageFilter[] = ['all', 'italiano', ...LANGUAGES.filter((l) => l !== 'it')];
export const languageFilterLabel = (f: LanguageFilter): string =>
  f === 'all' ? 'Tutte' : f === 'italiano' ? 'Solo italiano' : LANGUAGE_NAME[f].charAt(0).toUpperCase() + LANGUAGE_NAME[f].slice(1);

export interface WorkFilters {
  mode: ModeFilter;
  country: CountryFilter;
  lang: LanguageFilter;
}
export const ANY_WORK: WorkFilters = { mode: 'all', country: 'all', lang: 'all' };
export const filtersWork = (f: WorkFilters) => f.mode !== 'all' || f.country !== 'all' || f.lang !== 'all';

/** The card tags a work filter reads: the server works out the mode, country and language (workTags.ts) */
export type WorkTagged = Pick<Match, 'workMode' | 'country' | 'language'> & { facts: Pick<JobFacts, 'languages'> | null };

/** Passes the work filters: how, where, which languages */
export function passesWork(m: WorkTagged, f: WorkFilters): boolean {
  const remote = m.workMode === 'remoto' || m.workMode === 'ibrido';
  if (f.mode === 'flessibile' ? !remote : f.mode === 'sede' ? remote : f.mode !== 'all' && m.workMode !== f.mode) return false;
  const abroad = m.country !== null && m.country !== 'Italia';
  if ((f.country === 'italia' && abroad) || (f.country === 'estero' && !abroad)) return false;
  const asked = m.facts?.languages ?? [];
  if (f.lang === 'italiano') return m.language === null && !asked.some((l) => l.lang !== 'it' && !l.plus);
  return f.lang === 'all' || m.language === f.lang || asked.some((l) => l.lang === f.lang);
}

/**
 * Roles a posting can hire for: a closed list, so the LLM can only pick real ones (gender-neutral
 * "/a" forms, as Italian job ads write them). Shown as tags under the title, most specific first.
 */
export const JOB_ROLES = [
  'Segretario/a', 'Receptionist', 'Impiegato/a amministrativo/a', 'Addetto/a front office', 'Addetto/a back office',
  'Addetto/a accoglienza', 'Centralinista', 'Addetto/a inserimento dati', 'Contabile', 'Assistente alla poltrona',
  'Operatore/trice call center', 'Customer care', 'Commesso/a', 'Addetto/a vendite', 'Cassiere/a', 'Banconista',
  'Scaffalista', 'Magazziniere/a', 'Addetto/a logistica', 'Addetto/a pulizie', 'Cameriere/a', 'Barista', 'Aiuto cuoco/a',
  'Receptionist hotel', 'Hostess / steward / promoter', 'Operaio/a', 'Addetto/a produzione', 'OSS / assistenza',
  'Educatore/trice', 'Agente di commercio', 'Consulente commerciale', 'Autista', 'Tecnico/a / specialista',
  'Responsabile / manager', 'Altro',
] as const;

/** Earlier (feminine) role labels and their current names: stored roles are converted at startup */
export const ROLE_RENAMES: Record<string, string> = {
  'Segretaria': 'Segretario/a',
  'Impiegata amministrativa': 'Impiegato/a amministrativo/a',
  'Addetta front office': 'Addetto/a front office',
  'Addetta back office': 'Addetto/a back office',
  'Addetta accoglienza': 'Addetto/a accoglienza',
  'Addetta inserimento dati': 'Addetto/a inserimento dati',
  'Operatrice call center': 'Operatore/trice call center',
  'Commessa': 'Commesso/a',
  'Addetta vendite': 'Addetto/a vendite',
  'Cassiera': 'Cassiere/a',
  'Magazziniera': 'Magazziniere/a',
  'Addetta logistica': 'Addetto/a logistica',
  'Addetta pulizie': 'Addetto/a pulizie',
  'Cameriera': 'Cameriere/a',
  'Aiuto cuoca': 'Aiuto cuoco/a',
  'Hostess / promoter': 'Hostess / steward / promoter',
  'Operaia': 'Operaio/a',
  'Addetta produzione': 'Addetto/a produzione',
  'Educatrice': 'Educatore/trice',
  'Tecnica / specialista': 'Tecnico/a / specialista',
};
export type JobRole = (typeof JOB_ROLES)[number];

/** Is this chat a private chat with the bot? Users' ids are positive numbers; groups' and channels' are negative, or @names */
export const isPrivateChat = (chatId: string | undefined): boolean => /^\d{1,20}$/.test(chatId ?? '');

/** "6,4 km" under 10 km, "23 km" from there */
export function formatKm(km: number): string {
  return km < 10 ? `${km.toLocaleString('it-IT', { maximumFractionDigits: 1 })} km` : `${Math.round(km)} km`;
}

/** Where a home in Italy can be: a pasted point outside it is a typo or swapped numbers */
export const ITALY_BOUNDS = { south: 35, north: 47.5, west: 6, east: 19 } as const;

const inItaly = (lat: number, lon: number) =>
  lat >= ITALY_BOUNDS.south && lat <= ITALY_BOUNDS.north && lon >= ITALY_BOUNDS.west && lon <= ITALY_BOUNDS.east;

/** A home point in Italy, or an Italian sentence saying what is wrong with it */
export function checkCoords(lat: number, lon: number): { lat: number; lon: number } | string {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return 'Coordinate mancanti';
  if (inItaly(lat, lon)) return { lat, lon };
  if (inItaly(lon, lat)) return 'Le coordinate sembrano invertite: prima la latitudine (es. 45.46), poi la longitudine (es. 9.19)';
  return 'Questo punto non è in Italia: controlla le coordinate';
}

/**
 * The home's point from what the person pasted: "45.4642, 9.1900" as a maps app copies it (also with spaces, or a
 * maps link holding "@45.4642,9.19" or "query=45.4642,9.19"). An Italian sentence explaining the problem otherwise.
 */
export function parseCoords(text: string): { lat: number; lon: number } | string {
  const m = /(-?\d{1,2}\.\d+)\s*(?:,|\s)\s*(-?\d{1,3}\.\d+)/.exec(text.replace(/%2C/gi, ','));
  if (!m) return 'Scrivi le due coordinate con il punto per i decimali, separate da una virgola: es. 45.4642, 9.1900';
  return checkCoords(Number(m[1]), Number(m[2]));
}

/** Straight-line distance in km (haversine) */
export function haversineKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** Under the home address: what a lookup that didn't find the house means for the distances (null: nothing to say) */
export function homePrecisionNote(home: { precision?: HomePrecision; pinned?: boolean; lat?: number } | undefined): string | null {
  if (!home || home.pinned) return null;
  // Placed before the lookup's precision was kept (#110): it may be only the street
  if (home.lat !== undefined && !home.precision) {
    return 'Non si sa se casa è stata trovata al numero civico o solo come via: se i km o i minuti a piedi ti sembrano sbagliati, correggi il punto qui sotto.';
  }
  if (home.precision === 'street') {
    return 'Trovata solo la via, non il numero civico: distanze e minuti a piedi possono sbagliare di qualche centinaio di metri. Correggi il punto qui sotto.';
  }
  if (home.precision === 'area') {
    return 'Trovata solo la zona, non la casa: le distanze possono sbagliare anche di più di un chilometro. Correggi il punto qui sotto.';
  }
  return null;
}

/** "Il punto si è spostato di 210 m" / "di 1,3 km"; null when it hardly moved or there was none before */
export function homeMoveText(meters: number | null): string | null {
  if (meters === null || meters < 10) return null;
  return `Il punto si è spostato di ${meters < 1000 ? `${Math.round(meters / 10) * 10} m` : formatKm(Math.round(meters / 100) / 10)}.`;
}

/**
 * The distance from home as people read it, on the card and in Telegram: a straight line, not the trip; «circa»
 * when the workplace is a guess, and «fino al centro» when it was measured to the centre of the job's town (written
 * just before it) or of the district the posting names: most postings name only the town, and the km aren't to the
 * workplace. `fromHome`: Telegram says «da casa». The AI gets its own line (describeDistance).
 */
export function homeDistanceText(
  km: number, m: Pick<Match, 'distancePrecise' | 'workSource' | 'workArea'>, fromHome = false,
): string {
  const centre = !m.distancePrecise && m.workSource === 'area'
    ? `${fromHome ? ' da casa al' : ' fino al'} centro${m.workArea ? ` di ${m.workArea}` : ''}`
    : null;
  return `${m.distancePrecise ? '' : 'circa '}${formatKm(km)} in linea d'aria${centre ?? (fromHome ? ' da casa' : '')}`;
}

/** Google Maps search (no API key needed) */
export function mapsSearchUrl(query: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

/**
 * Map link for a job: where the work is (#232). The workplace's address when known (typed by the user, the employer
 * on the map, written in the posting, the branch); else the district and town the posting names, with the employer's
 * name when it is named and isn't a staffing agency («Bar Centrale, Rho»). Never the publisher: an agency's office is
 * not the workplace. A remote job with no place: none.
 */
export function jobMapsUrl(m: Pick<Match, 'workAddress' | 'workSource' | 'workArea' | 'employer' | 'location'>): string | undefined {
  if (m.workSource !== 'area' && m.workAddress) return mapsSearchUrl(m.workAddress);
  const town = (m.location ?? '').replace(/^Da remoto(?: · |$)/, '').trim();
  const place = [m.workArea, town].filter(Boolean).join(', ');
  if (!place) return undefined;
  const employer = m.employer && !isStaffingAgency(m.employer) ? m.employer : null;
  return mapsSearchUrl([employer, place].filter(Boolean).join(', '));
}

// Lowercase, no accents, words separated by single spaces
const plain = (s: string | null | undefined) =>
  (s ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Hours of a part-time week: 10 to 34 */
const WEEK_HOURS = '(?:1\\d|2\\d|3[0-4])';
/** The contract field and the title are short: «PT» or «20 ore» there is the week ("24 ore su 24" is a service) */
const PART_TIME = new RegExp(`(?:^| )(?:part ?time|parttime|tempo parziale|pt|${WEEK_HOURS} ore(?! su 24)(?! 24))(?: |$)`);
/**
 * In a description «20 ore» alone may be a shift or a course («turni di 12 ore», «corso di 20 ore») and «PT» a
 * personal trainer: there the week has to be said («20 ore settimanali», «30 h/settimana», «contratto di 20 ore»)
 */
const PART_TIME_TEXT = new RegExp(
  `(?:^| )(?:part ?time|parttime|tempo parziale|${WEEK_HOURS} (?:ore|h) (?:settimanali|settimana|sett|a settimana|alla settimana`
  + `|per settimana)|(?:contratto|orario) (?:di |da )?${WEEK_HOURS} ore)(?: |$)`,
);
const FULL_TIME = /(?:^| )(?:full ?time|fulltime|tempo pieno|40 ore)(?: |$)/;

/**
 * Is it a part-time job? From the contract field or the title; from the description only when
 * it doesn't also speak of full time. Whole words: "part-time", "part time", "tempo parziale", "PT", "20 ore"...
 */
export function isPartTime(job: { contract?: string | null; title?: string | null; description?: string | null }): boolean {
  if (PART_TIME.test(plain(job.contract)) || PART_TIME.test(plain(job.title))) return true;
  if (FULL_TIME.test(plain(job.contract)) || FULL_TIME.test(plain(job.title))) return false;
  const d = plain(job.description);
  return PART_TIME_TEXT.test(d) && !FULL_TIME.test(d);
}

// Staffing agencies and aggregators: real companies, but the employer is someone else (their office isn't the
// workplace). The names are national agencies of the ministry's Albo informatico delle Agenzie per il lavoro, with
// the ways postings write them (only names that can't be another business: "Quanta" and "Ali" only with their legal
// form); any company calling itself "agenzia per il lavoro" or "ApL" (not as its first word, "APL Logistics" is a
// carrier) is one too. A name of two words is often written as one ("ManpowerGroup", "StartPeople"): the space is
// optional in those. Whether a publisher is authorized also comes from the whole Albo (shared/agencies.ts).
const AGENCY_NAMES = [
  'adecco', 'randstad', 'gi ?group', 'manpower(?: ?group)?', 'experis', 'umana', 'openjobmetis', 'openjob', 'synergie', 'etjca',
  'temporary', 'orienta', 'lavoro ?piu', 'during', 'e ?work', 'start ?people', 'staff s ?p ?a', 'maw',
  'men ?at ?work', 'tempor', 'kelly', 'axl', 'ali s ?p ?a', 'articolo ?1', 'eurointerim', 'generazione vincente', 'humangest',
  'iziwork', 'injob', 'job ?italia', 'lavorint', 'oasi lavoro', 'quanta s ?p ?a', 'quanta risorse umane', 'trenkwalder',
  'tempi moderni', 'hays', 'page ?personnel', 'michael ?page', 'spring ?professional', 'hunters ?group', 'impiegando', 'jobtech',
].join('|');
/** Calls itself an agency: «… Agenzia per il Lavoro», «… ApL» */
const CALLS_ITSELF_AGENCY = /(?:^| )agenzia per il lavoro(?: |$)|. apl(?: |$)/;
const AGENCIES = new RegExp(`(?:^| )(?:${AGENCY_NAMES})(?: |$)|${CALLS_ITSELF_AGENCY.source}`);

/** A staffing agency: its address is not where the work is */
export const isStaffingAgency = (company: string | null | undefined) => AGENCIES.test(plain(company));

// One of the list's names standing for the whole name, with only its legal form, «Italia», «Group» and the like, or a
// branch («Adecco Italia S.p.A. - Filiale di Rho») after it. A word of the list inside another business's name («Bar
// Tempi Moderni», «Kelly's Pub», «Cooperativa Sociale Promozione Umana») makes it a staffing agency for the workplace
// (isStaffingAgency, which only skips its office), never for who hires
const AGENCY_ITSELF = new RegExp(`^(?:${AGENCY_NAMES})(?: (?:${[
  'italia', 'italy', 'group', 'holding', 'services', 'solutions', 'professionals?', 'recruitment', 'search', 'selection', 'staffing',
  'hr', 'international', 's ?p ?a', 's ?r ?l ?s?', 's ?a ?s', 's ?n ?c', 'unipersonale', 'a socio unico', 'con socio unico',
  'agenzia per il lavoro', 'apl',
].join('|')}))*(?: (?:filiale|filiali|sede|branch|ufficio|divisione|agenzia)(?: .*)?)?$`);

/**
 * Surely a staffing agency, not a business with one of its words in the name: it calls itself one («… ApL», «…
 * Agenzia per il Lavoro»), or its whole name is one of the list's (AGENCY_ITSELF)
 */
export function isAgencyItself(name: string | null | undefined): boolean {
  const p = plain(name);
  return CALLS_ITSELF_AGENCY.test(p) || AGENCY_ITSELF.test(p);
}

// Legal forms and the words an agency adds to its name: "Gi Group S.p.A." in the Albo, "GI GROUP SPA" or "Gi Group"
// in a posting. Only words that can't be part of a name ("SA", "AG" or "ApL" can: "APL Logistics"), and never the
// first word ("SAS Institute" isn't "institute")
const LEGAL_FORM = new RegExp(` (?:${[
  's ?p ?a', 's ?r ?l ?s?', 's ?n ?c', 's ?a ?s', 's ?a ?p ?a', 's ?c ?a ?r ?l', 's ?c ?r ?l', 's ?c ?p ?a', 's ?c ?s',
  'soc(?:ieta)? coop(?:erativa)?(?: sociale)?(?: a r ?l)?', 'cooperativa sociale', 'o ?n ?l ?u ?s', 'impresa sociale',
  'societa (?:a responsabilita limitata(?: semplificata)?|per azioni|in nome collettivo|in accomandita semplice|consortile)',
  '(?:a|con) socio unico', 'unipersonale', 'in liquidazione', 'ltd', 'limited', 'gmbh', 'sagl', 'llc', 'inc', 'plc',
  'societa benefit', 'agenzia per il lavoro',
].join('|')})(?= |$)`, 'g');

/**
 * A publisher's name as the Albo informatico snapshot keeps it (shared/agencies.ts): plain words, without its legal
 * form and «agenzia per il lavoro», initials joined ("M.C. Engineering" and "MC Engineering" are one name)
 */
export function agencyKey(name: string | null | undefined): string {
  const strip = (s: string) => s.replace(LEGAL_FORM, ' ').replace(/ +/g, ' ').trim();
  // Legal forms first ("Studio A S.r.l." is "studio a"), then again once the initials are joined
  return strip(strip(plain(name)).replace(/(?<=(?:^| )[a-z0-9]) (?=[a-z0-9](?: |$))/g, ''));
}

let albo: Set<string> | undefined;
/**
 * In the dated snapshot of the ministry's Albo informatico (`npm run albo:update`): a valid registration in one of its
 * sections. Names of two letters or less say too little to tell an agency from another business.
 */
export function inAlbo(name: string | null | undefined): boolean {
  const key = agencyKey(name);
  return key.length >= 3 && (albo ??= new Set(ALBO_AGENCIES)).has(key);
}

/** Job boards in the list above: not agencies authorized to publish for clients they don't name (not in the Albo) */
const AGGREGATORS = /(?:^| )impiegando(?: |$)/;
/** "Aut. Min. Prot. N. …": the ministerial authorization authorized agencies write in their postings */
const AUTHORIZATION = /\baut(?:\.|orizzazione)?\s*(?:min(?:\.|isteriale|istero)?|ministeriale)\b/i;

/**
 * A known staffing agency, one in the Albo informatico snapshot, or one quoting its ministerial authorization in the
 * posting. In Italy only authorized agencies may publish a posting without naming the employer (d.lgs. 276/2003, art. 9).
 */
export function isAuthorizedAgency(company: string | null | undefined, text = ''): boolean {
  return (isStaffingAgency(company) && !AGGREGATORS.test(plain(company))) || inAlbo(company) || AUTHORIZATION.test(text);
}

// Public bodies and public employment services: their postings (a concorso, a job centre's offer for a
// business it doesn't name) are not CV harvesting. Only at the start of the name: "La Provincia di Como"
// is a newspaper, "Bar Comune" a bar.
const PUBLIC_BODY = new RegExp(`^(?:${[
  'comune', 'unione dei comuni', 'regione', 'provincia', 'citta metropolitana', 'ministero', 'dipartimento', 'asl', 'asst',
  'ats', 'ausl', 'usl', 'ulss', 'azienda (?:ospedaliera|sanitaria|socio ?sanitaria|ulss|usl)', 'universita', 'politecnico',
  'inpa', 'centr[oi] per l impiego', 'cpi', 'istituto comprensivo', 'camera di commercio', 'inps', 'inail',
  'agenzia delle entrate',
].join('|')})(?: |$)`);

/** A public administration or a public job centre ("Comune di …", "ASST …", "inPA", "Centro per l'impiego") */
export const isPublicBody = (name: string | null | undefined) => PUBLIC_BODY.test(plain(name));

/** May this publisher leave the employer unnamed? Authorized agencies and public bodies may (d.lgs. 276/2003, art. 6, 9) */
export const mayHideEmployer = (publisher: string | null | undefined, text = '') =>
  isPublicBody(publisher) || isAuthorizedAgency(publisher, text);

/**
 * Postings in COMPANY_WINDOW_DAYS by a publisher that never names the employer: from here, it is collecting CVs
 * («Sospetto», judge.ts)
 */
export const HARVEST_POSTINGS = 20;

/**
 * An "employer name" that is really a description ("Azienda attiva nel settore delle forniture", "agenzia di
 * pubbliche relazioni…"): four words or more, none after the first capitalized, no legal form (names have them).
 */
export function looksLikeDescription(name: string): boolean {
  const words = name.trim().split(/\s+/);
  if (words.length < 4 || words.slice(1).some((w) => /^[A-Z0-9]/.test(w))) return false;
  return !/\b(s\.?r\.?l|s\.?p\.?a|s\.?n\.?c|s\.?a\.?s)\b/i.test(name);
}

// The jobs of a staffing agency's own staff, who find and select the candidates (#232): «Recruiter», «Talent
// acquisition», «HR consultant», «Consulente di filiale», «Junior consultant», «Consulente per il lavoro»,
// «Selezionatore/trice del personale», «Addetto/a alla selezione», «Stage in ricerca e selezione». Selection is the job
// only with a role word next to it: «Selezione personale per nuova apertura» or «Impiegato/a contabile - Ricerca e
// selezione» are an agency's postings for its clients. Not a «Recruiting day» or «Recruitment event» for a client, a
// «selezionatrice» of fruit nor a «consulente del lavoro» (a profession of its own); not the roles a client hires
// through an agency just as often («HR generalist», «Addetto/a paghe», «Account manager»)
const RECRUITING_ROLE = new RegExp(`(?:^| )(?:${[
  'recruit(?:er|ers|ing|ment)(?! (?:day|days|event|events|week|tour)(?: |$))', 'talent acquisition', 'head ?hunters?',
  '(?:hr|risorse umane|recruitment|job|talent|staffing|branch|junior) consultants?',
  'consulente (?:hr|risorse umane|per il lavoro|di filiale|(?:di |della |alla |in )?(?:ricerca e )?selezione)',
  '(?:addett[oaie]|specialist[ae]?|stage|stagista|tirocini[oa]|tirocinante|assistente|responsabile|impiegat[oaie]|coordinat(?:ore|rice))'
    + '(?: [aei])? (?:alla |di |in |della |area |ufficio )?(?:ricerca e )?selezione',
  '(?:ricerca e )?selezione(?: (?:del |di )?personale)? (?:specialist|consultant|assistant|intern|junior|senior)',
  'selezionat(?:ore|rice|ori|rici)(?: (?:trice|rice|ore|a|i|e))? (?:(?:del |di )?personale|hr|risorse umane)',
].join('|')})(?= |$)`, 'g');
/** Another job in the same title («Recruiting event magazzinieri/e», «Addetto/a alla selezione rifiuti»): a client's */
const OTHER_JOB = new RegExp(`(?:^| )(?:${[
  'addett\\w*', 'operai\\w*', 'operator\\w*', 'operatric\\w*', 'magazzin\\w*', 'impiegat\\w*', 'commess\\w*', 'cassier\\w*',
  'carrellist\\w*', 'mulettist\\w*', 'autist\\w*', 'vendit\\w*', 'camerier\\w*', 'barist\\w*', 'cuoc\\w*', 'receptionist',
  'segretari\\w*', 'contabil\\w*', 'amministrativ\\w*', 'infermier\\w*', 'oss', 'educat\\w*', 'manutent\\w*', 'elettricist\\w*',
  'saldator\\w*', 'murator\\w*', 'idraulic\\w*', 'meccanic\\w*', 'tecnic\\w*', 'ingegner\\w*', 'sviluppat\\w*', 'developer\\w*',
  'pulizi\\w*', 'facchin\\w*', 'confezion\\w*', 'cernit\\w*', 'bracciant\\w*', 'ortofrutt\\w*', 'frutta', 'rifiuti', 'materiali',
  'produzione', 'generic\\w*', 'picker\\w*', 'driver\\w*',
].join('|')})(?: |$)`);
/** «… per azienda cliente», «… per conto di …» in the title: for a client */
const FOR_A_CLIENT = /(?:^| )(?:client[ei]|per conto)(?: |$)/;

/** A title for someone who recruits, and for no other job: the one job a staffing agency publishes for itself */
export function isRecruitingRole(title: string | null | undefined): boolean {
  const p = plain(title);
  const rest = p.replace(RECRUITING_ROLE, ' ');
  return rest !== p && !OTHER_JOB.test(rest) && !FOR_A_CLIENT.test(p);
}

/**
 * Who hires and who published: the employer named in the posting's text wins over the company field (often a staffing
 * agency or the site that published it); a posting by an intermediary that doesn't name the employer has none, only
 * what the text says about it. A staffing agency hires only its own recruiters (isRecruitingRole): for any other job it
 * published the posting for a client, even when the AI read it as the employer (#232), so the card reads «Azienda non
 * indicata · tramite l'agenzia …», «Nome azienda» leaves it out, its office and website aren't looked up as the
 * employer's, and the judgement goes as for any agency's posting. The AI's employer is taken for an agency only when
 * surely one (isAgencyItself: «Bar Tempi Moderni» is a bar), and another name than an agency's company field is its
 * client (an agency doesn't publish through another one). Not every name of the Albo snapshot: CAFs, trade unions,
 * schools and other businesses registered there hire their own staff too.
 */
export function employerOf(job: { company: string | null; facts: JobFacts | null; title: string | null }): {
  employer: string | null;
  publisher: string | null;
  employerAbout: string | null;
} {
  const company = job.company?.trim() || null;
  const named = job.facts?.employer?.trim() || null;
  const about = job.facts?.employerAbout?.trim() || null;
  const same = named !== null && company !== null && (plain(company).includes(plain(named)) || plain(named).includes(plain(company)));
  // The one job an agency publishes for itself. The AI's intermediary flag is no help here: it is about the company
  // field (a job site publishing the agency's own job is an intermediary too), and facts.ts turns it false whenever
  // the employer is the company field
  const ownJob = isRecruitingRole(job.title);
  // A description where the name should be: the employer is not named, only described
  const described = named !== null && !same && looksLikeDescription(named);
  // ...unless the posting is the employer's own (no intermediary): then it is the company that published it, if not
  // an agency describing its client
  if (described && job.facts?.intermediary === false && company && (ownJob || !isAgencyItself(company))) {
    return { employer: company, publisher: null, employerAbout: null };
  }
  if (named && !described) {
    // The agency itself named as the employer: it is the publisher, of a posting that doesn't name the employer
    if (!ownJob && (isAgencyItself(named) || (same && isAgencyItself(company)))) {
      return { employer: null, publisher: company !== null && (same || isStaffingAgency(company)) ? company : named, employerAbout: about };
    }
    return { employer: same ? company : named, publisher: same ? null : company, employerAbout: null };
  }
  // No name: the company field publishes for someone else (here the AI's flag means just that), or is an agency and
  // the job isn't its own recruiter's
  if (described || job.facts?.intermediary || (isStaffingAgency(company) && !ownJob)) {
    return { employer: null, publisher: company, employerAbout: about ?? (described ? named : null) };
  }
  return { employer: company, publisher: null, employerAbout: null };
}

/** "Bar Centrale" · "Negozio di abbigliamento in centro" · "Azienda non indicata", for a card or a message */
export function employerLabel(m: { employer: string | null; employerAbout: string | null }): string {
  if (m.employer) return m.employer;
  const about = m.employerAbout?.trim();
  return about ? about[0]!.toUpperCase() + about.slice(1) : TRUST_LABEL.unnamed;
}

/**
 * The publisher is an «agenzia per il lavoro»: a known one or one in the Albo snapshot (any of its sections: temp
 * staffing, search and selection, outplacement…). A job site that publishes for others is not (the posting's text,
 * with its ministerial authorization, isn't here)
 */
export const isAgencyPublisher = (publisher: string | null | undefined) => !!publisher && isAuthorizedAgency(publisher);

/**
 * What to ask an agency, in plain words (the card's tooltip and its details). True for every Albo section: a temp
 * agency hires and sends you to the employer, a headhunter's employer hires you directly, and the snapshot doesn't
 * say which one it is. `named`: the posting names the employer, so only who hires is left to ask
 */
export const agencyAsk = (named: boolean) =>
  `chiedi ${named ? '' : "per quale azienda è il lavoro e "}chi ti assume, l'agenzia o l'azienda stessa`;
/** The card's tooltip on «tramite l'agenzia …», for the employer it names (or none) */
export const agencyHint = (employer: string | null) =>
  `Annuncio pubblicato da un'agenzia per il lavoro${employer ? ` per conto di ${employer}` : ''}: ${agencyAsk(employer !== null)}.`;

/**
 * Who hires and through whom, as a card and a Telegram message word it (#232): `who` is the employer, what the
 * posting says about it or «Azienda non indicata»; `via` the publisher, «tramite l'agenzia Adecco» for a staffing
 * agency, «tramite Atlas» for another one. `unnamedSaid`: «Azienda non indicata» is already said next to it (the
 * card's trust tag, the message's reminder to ask for the name), so it isn't said twice: `who` is then null and `via`
 * stands alone («Pubblicato da Atlas»). Both null when the posting says nothing about the company.
 */
export function companyParts(
  m: { employer: string | null; employerAbout: string | null; publisher: string | null },
  unnamedSaid = false,
): { who: string | null; via: string | null } {
  if (!m.employer && !m.employerAbout && !m.publisher) return { who: null, via: null };
  const agency = isAgencyPublisher(m.publisher);
  const who = unnamedSaid && !m.employer && !m.employerAbout?.trim() && m.publisher ? null : employerLabel(m);
  if (!m.publisher) return { who, via: null };
  if (who) return { who, via: `tramite ${agency ? "l'agenzia " : ''}${m.publisher}` };
  return { who, via: `${agency ? "Tramite l'agenzia" : 'Pubblicato da'} ${m.publisher}` };
}

/** «Azienda non indicata · tramite l'agenzia Adecco», «Bar Centrale», for a line of text; '' when nothing is known */
export function companyText(m: Parameters<typeof companyParts>[0], unnamedSaid = false): string {
  const { who, via } = companyParts(m, unnamedSaid);
  return [who, via].filter(Boolean).join(' · ');
}

/** Usual hours when the profile doesn't say: full time 9-18, part time 9-13, every day; weekdays in the school period */
export const DEFAULT_COMMUTE: Commute = {
  day: 'weekday-school',
  fullTime: { start: '09:00', end: '18:00' },
  partTime: { start: '09:00', end: '13:00' },
  weekend: {
    fullTime: { start: '09:00', end: '18:00' },
    partTime: { start: '09:00', end: '13:00' },
  },
};

/** An Italian school day, roughly: mid September to early June, without the Christmas break */
export function inSchoolPeriod(iso: string): boolean {
  const md = iso.slice(5);
  if (md >= '06-09' && md <= '09-14') return false;
  return !(md >= '12-23' || md <= '01-06');
}

export const isWeekend = (day: TransitDay) => day === 'saturday' || day === 'sunday';

/** The hours assumed for a job on that day: the profile's part-time or full-time ones, weekend or weekdays */
export function assumedShift(commute: Commute | undefined, partTime: boolean, day: TransitDay = 'weekday-school'): Shift {
  const c = commute ?? DEFAULT_COMMUTE;
  const shifts = isWeekend(day) ? c.weekend ?? c : c;
  return partTime ? shifts.partTime : shifts.fullTime;
}

/** "08:05" -> 485; undefined when not a valid time */
export function parseHHMM(s: string | undefined): number | undefined {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(s ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : undefined;
}

/**
 * Google Maps directions by public transport (no API key); opened by the user in their browser. Without an origin they
 * start from where the phone is
 */
export function mapsDirectionsUrl(origin: string | null, destination: string): string {
  const q = new URLSearchParams({ api: '1', ...(origin && { origin }), destination, travelmode: 'transit' });
  return `https://www.google.com/maps/dir/?${q}`;
}

/**
 * The AI often writes "la candidata" / "il candidato" despite the prompt: use the profile's first
 * name instead ("della candidata" -> "di Maria"). Applied when reasons are shown or sent.
 */
export function personalize(text: string, profileName: string): string {
  const first = profileName.trim().split(/\s+/)[0];
  if (!first) return text;
  const forms: [RegExp, string][] = [
    [/\b(della|del)\s+candidat[ao]\b/gi, `di ${first}`],
    [/\b(alla|al)\s+candidat[ao]\b/gi, `a ${first}`],
    [/\b(dalla|dal)\s+candidat[ao]\b/gi, `da ${first}`],
    [/\b(nella|nel)\s+candidat[ao]\b/gi, `in ${first}`],
    [/\b(sulla|sul)\s+candidat[ao]\b/gi, `su ${first}`],
    [/\b(la|il)\s+candidat[ao]\b/gi, first],
  ];
  let out = text;
  for (const [re, by] of forms) out = out.replace(re, by);
  return out;
}

// ---- Getting to work ---------------------------------------------------------------------------

export const TRAVEL_LABEL: Record<import('./types.ts').TravelMode, string> = {
  car: 'Auto o moto', bus: 'Autobus', train: 'Treno', bike: 'Bici o a piedi',
};

/** Does the profile get to work this way? Not asked yet: only the bus (what the app showed before) */
export function usesTravel(profile: Pick<import('./types.ts').Profile, 'travel'>, mode: import('./types.ts').TravelMode): boolean {
  return profile.travel ? profile.travel.modes.includes(mode) : mode === 'bus';
}

/** By bus or train: «Come arrivare» and the card's minutes come from the timetables, which can have both */
export function usesTransit(profile: Pick<import('./types.ts').Profile, 'travel'>): boolean {
  return usesTravel(profile, 'bus') || usesTravel(profile, 'train');
}

const plainPlace = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Town of a job's location: its first part ("Rho (MI), Lombardia" -> "rho") */
export const jobTown = (location: string | null | undefined) => plainPlace((location ?? '').split(/[,(]/)[0] ?? '');

/**
 * From this far, the centre of the candidate's own town is a trip of its own (a home in an outlying village of a
 * large municipality): a job given only as that town is shown with the distance and the bus to its centre
 */
export const OWN_TOWN_FAR_KM = 3;

/**
 * Whether a job's distance means something. To the company or the district the posting names it is; to the town
 * centre only (no address known) it is shown for other towns, and for the candidate's own when home is
 * OWN_TOWN_FAR_KM or more from its centre: nearer, a job "in Milano" could be anywhere around home.
 */
export function showDistance(
  m: Pick<Match, 'distanceKm' | 'distancePrecise' | 'location'> & { workArea?: string | null },
  profile: Pick<import('./types.ts').Profile, 'location' | 'home'>,
): boolean {
  if (m.distanceKm === null) return false;
  // To the company, or to the district the posting names: a place of its own
  if (m.distancePrecise || m.workArea) return true;
  const town = jobTown(m.location);
  if (!town) return false;
  const own = [profile.location.searchWhere, ...(profile.home?.address ?? '').split(/[,\d]+/)].map(plainPlace).filter(Boolean);
  return !own.includes(town) || m.distanceKm >= OWN_TOWN_FAR_KM;
}

/**
 * Rough door-to-door minutes from a straight-line distance, computed here (sending the home position
 * to a routing service would leak it): roads are about 1.3 times longer; a car averages 30 km/h in
 * town and 50 beyond, plus 3 minutes to park; a bike 15 km/h, for up to 12 km of road.
 */
export function travelMinutes(km: number, mode: 'car' | 'bike'): number | null {
  const road = km * 1.3;
  if (mode === 'bike') return road > 12 ? null : Math.max(5, Math.round((road / 15) * 60 / 5) * 5);
  const minutes = road <= 10 ? (road / 30) * 60 : 20 + ((road - 10) / 50) * 60;
  return Math.max(5, Math.round((minutes + 3) / 5) * 5);
}

/**
 * What getting to work costs when the profile doesn't say (#267): a monthly bus or train pass in a mid-sized Italian
 * town, and a small car's fuel and wear a km of road. Rough on purpose: Profilo → Dove lets each person put their own
 */
export const TRIP_COST = { busPass: 35, carCents: 20 } as const;

export const REMOTE_AREA_LABEL: Record<import('./types.ts').RemoteArea, string> = {
  it: 'Italia', eu: 'Europa', americas: 'America (Nord e Sud)', world: 'Tutto il mondo',
};

/** Searches remote jobs: remote is fine (or the only choice) */
export const wantsRemote = (p: Pick<import('./types.ts').Profile, 'location' | 'travel'>) =>
  p.location.allowRemote || Boolean(p.travel?.remoteOnly);

// ---- applications ------------------------------------------------------------------------

export const APP_STAGES: readonly AppStage[] = ['sent', 'reply', 'interview', 'offer', 'no'];
export const APP_STAGE_LABEL: Record<AppStage, string> = {
  sent: 'Inviata, in attesa',
  reply: 'Mi hanno risposto',
  interview: 'Colloquio fissato',
  offer: 'Proposta di lavoro',
  no: 'Non è andata',
};
/** Days without news before suggesting a follow-up, when the profile doesn't say */
export const DEFAULT_FOLLOW_UP_DAYS = 7;
/** «Ricordamelo tra 4 giorni» under a follow-up nudge, on Telegram and in Candidature */
export const SNOOZE_DAYS = 4;

/** Whole days since an ISO time */
export const daysSince = (iso: string, now = Date.now()) => Math.floor((now - Date.parse(iso)) / 86_400_000);

/** Since when an application waits for an answer: the day it was sent, or its interview («Aspetto risposta»); else null */
export const waitingSince = (app: Application | null): string | null =>
  app?.stage === 'sent' ? app.at : app?.stage === 'interview' && app.interview?.waiting ? app.interview.at : null;

/**
 * Days since an application, or its interview, that still waits for an answer after `days` (time to follow it up), else
 * null. Put off («Ho sollecitato», «Ricordamelo tra 4 giorni», «Aspetto risposta», here or on Telegram): not before
 * `remindAfter`.
 */
export function followUpDue(app: Application | null, days: number, now = Date.now()): number | null {
  const since = waitingSince(app);
  if (since === null || days <= 0) return null;
  if (app?.remindAfter && Date.parse(app.remindAfter) > now) return null;
  const waited = daysSince(since, now);
  return waited >= days ? waited : null;
}

/**
 * Is the stored description only part of the posting? Jooble gives a snippet, freehire's preview (before its
 * agent search) cuts the text at about 1000 characters, Adzuna's API at 500 (ending with «…»); a very short text
 * from another source is a snippet too. ClicLavoro Veneto's is the whole offer, read from its page, however short.
 */
export function isExcerptText(source: string, length: number): boolean {
  if (source === 'manual' || source === 'cliclavoro') return false;
  if (source === 'jooble') return true;
  if (source === 'freehire') return length >= 850;
  if (source === 'adzuna') return length >= 450;
  return length > 0 && length < 300;
}

// ---- the profile's limits ------------------------------------------------------------------------

/**
 * What a profile may hold: the server's check (profiles.ts) and the profile forms read these, so a form never
 * lets through what a save refuses. A number alone is a text's length in characters (counted after trimming);
 * `{ items, length }` is a list (how many entries, and each one's length); `{ min, max }` is a whole number.
 * Profile files are checked with these when read: lowering one makes a file that holds more unreadable.
 */
export const PROFILE_LIMITS = {
  /** Name of the person looking for work */
  name: 80,
  /** Town where to search (location.searchWhere); a new profile also accepts it as its first zone, so ≤ places.length */
  town: 100,
  /** The area in words (location.label, "Bergamo e dintorni") */
  areaLabel: 200,
  /** Search radius around the town, km */
  radiusKm: { min: 5, max: 80 },
  /** Accepted zones and excluded zones (location.allowedPlaces, location.blockedPlaces), each list */
  places: { items: 200, length: 100 },
  /** Place names too vague to place a posting (location.vaguePlaces, set in the file only) */
  vaguePlaces: { items: 50, length: 100 },
  /** Kinds of job (tracks): at least one, at most this many */
  tracks: 10,
  /** A kind of job's id (lower-case letters, digits and hyphens) */
  trackId: 40,
  /** A kind of job's name, "Ufficio" */
  trackLabel: 120,
  /** A kind of job's priority: 1 is the preferred one */
  priority: { min: 1, max: 10 },
  /** The searches of one kind of job (tracks[].queries) */
  queries: { items: 30, length: 100 },
  /** Kinds of hours accepted ("full-time", "part-time") */
  hours: { items: 10, length: 40 },
  /** Words that discard a posting (exclude.keywords) */
  excludeWords: { items: 200, length: 100 },
  /** Languages spoken, in words */
  languages: 300,
  /** «Cosa ti interessa e cosa no», read by the AI */
  notes: 4000,
  /** Home address as typed */
  homeAddress: 200,
  /** The place found on the map for it (home.found, set by the server: cut to this, never refused) */
  homeFound: 300,
  /** «Netto minimo», euro a month (minNetMonthly) */
  minNetMonthly: { min: 100, max: 10_000 },
  /** «Abbonamento del bus o del treno», euro a month (travel.busPass) */
  busPass: { min: 0, max: 500 },
  /** «Costo dell'auto», cents a km (travel.carCents) */
  carCents: { min: 0, max: 200 },
  /** Year of birth: from `min` to the current year minus `minAge` (maxBirthYear) */
  birthYear: { min: 1940, minAge: 14 },
  /** CV files on a profile */
  cvFiles: 10,
  /** A CV's path inside private/ */
  cvPath: 300,
  /** An uploaded CV's size, MB (CV_MAX_BYTES) */
  cvMb: 5,
  /** Score from which a posting goes to Telegram (the form's slider offers a narrower range) */
  minScore: { min: 0, max: 100 },
  /** Hour of the daily summary on Telegram */
  digestHour: { min: 0, max: 23 },
  /** Days before suggesting a follow-up (0: never) */
  followUpDays: { min: 0, max: 60 },
  /** «Impara dai tuoi voti»: every how many new ratings (0: «Mai», the ratings don't change the scores) */
  relearnEvery: { min: 0, max: 100 },
} as const;

/** The latest year of birth a profile accepts */
export const maxBirthYear = (now = new Date()) => now.getFullYear() - PROFILE_LIMITS.birthYear.minAge;
/** An uploaded CV's size limit, bytes */
export const CV_MAX_BYTES = PROFILE_LIMITS.cvMb * 1024 * 1024;
/** A profile's photo (#337): the square JPEG the page draws and the server keeps, its side in points, and the file chosen, MB */
export const PHOTO = { minSide: 64, maxSide: 512, maxBytes: 200 * 1024, fileMb: 15 } as const;
/** Search radius around the profile's town, km (PROFILE_LIMITS.radiusKm, under its earlier names) */
export const RADIUS_MIN = PROFILE_LIMITS.radiusKm.min;
export const RADIUS_MAX = PROFILE_LIMITS.radiusKm.max;

// Short Italian words that are not acronyms
const SMALL_WORDS = new Set([
  'a', 'ad', 'al', 'ai', 'con', 'da', 'dal', 'dei', 'del', 'di', 'e', 'ed', 'fra', 'gli', 'i', 'il', 'in', 'la',
  'le', 'lo', 'nei', 'nel', 'o', 'per', 'su', 'sul', 'tra', 'un', 'una', 'uno', 'f', 'm', 'h',
]);

/**
 * Titles some sources send in ALL CAPS, in sentence case. Words of 2-3 letters that are
 * not common Italian words are kept as acronyms ("HR", "CAD", "ERP").
 */
export function displayTitle(title: string): string {
  const letters = title.replace(/[^\p{L}]/gu, '');
  if (letters.length < 4 || letters !== letters.toUpperCase()) return title;
  const text = title.replace(/\p{L}+/gu, (w) =>
    w.length >= 2 && w.length <= 3 && !SMALL_WORDS.has(w.toLowerCase()) ? w : w.toLowerCase());
  return text.replace(/\p{L}/u, (c) => c.toUpperCase());
}

export { SOURCE_LABEL } from './sources.ts';

// ---- apprenticeship and age ------------------------------------------------------------------
// In Italy an apprenticeship ("apprendistato professionalizzante") can start only up to 29 years of
// age, except for people receiving an unemployment benefit (NASpI), who can be hired as apprentices
// at any age (d.lgs. 81/2015, art. 44 and 47).

/** Age from the year of birth: [min, max] (the birthday may not have come yet this year) */
export function ageRange(birthYear: number | undefined, now = new Date()): [number, number] | null {
  if (!birthYear) return null;
  const years = now.getFullYear() - birthYear;
  return [years - 1, years];
}

const APPRENTICE = /\b(contratto (di|in) apprendistato|in apprendistato|apprendistato professionalizzante|con apprendistato)\b/i;

/** Is the job offered as an apprenticeship (from the facts read by the AI, the contract field, the title or the text)? */
export function isApprenticeship(job: { facts?: { contract?: string | null } | null; contract?: string | null; title?: string | null; description?: string | null }): boolean {
  return job.facts?.contract === 'apprendistato' || /apprendist/i.test(job.contract ?? '') || /apprendist/i.test(job.title ?? '')
    || APPRENTICE.test(job.description ?? '');
}

/** Why an apprenticeship doesn't fit the profile: 'too-old' (blocking), 'maybe' (turns 30 this year), or null */
export function apprenticeshipProblem(profile: { birthYear?: number; naspi?: boolean }, now = new Date()): 'too-old' | 'maybe' | null {
  const age = ageRange(profile.birthYear, now);
  if (!age || profile.naspi) return null;
  if (age[0] >= 30) return 'too-old';
  return age[1] >= 30 ? 'maybe' : null;
}

// ---- the rule filters -----------------------------------------------------------------------------

/** The languages a posting can be told apart in (postingLanguage on the server), in the profile's order (#260) */
export const POSTING_LANGUAGES: readonly PostingLanguage[] = ['en', 'de', 'fr', 'es'];

const FILTER_TEXT: Record<FilterKind, (value: string) => string> = {
  'keyword': (word) => `Escluso: contiene «${word}»`,
  'blocked-place': (place) => `Zona esclusa: ${place}`,
  'blocked-in-text': (place) => `Sede in zona esclusa: ${place}`,
  'abroad': (country) => `Da remoto ma all'estero: ${country}`,
  'outside-remote-area': (country) => `Da remoto fuori dalla zona scelta: ${country}`,
  'not-remote': (location) => `Non da remoto: ${location}`,
  'out-of-area': (location) => `Fuori zona: ${location}`,
  'language': (lang) => `Scritto in ${LANGUAGE_NAME[lang as Language] ?? lang}`,
  'title-missing': () => 'Titolo senza le parole richieste',
  'title-word': (word) => `Titolo contiene «${word}»`,
  'foreign-language': (lang) => `Chiede la conoscenza di ${LANGUAGE_NAME[lang as Language] ?? lang}`,
};

/** Why a job was discarded, as the card shows it (the one place that words it) */
export const filterText = (f: FilterResult): string => FILTER_TEXT[f.kind](f.value);

// ---- ratings («Ti piace?») and what the AI learns from them -----------------------------------------

/** The stars a posting can get, and what each one says (the stars' labels for screen readers and tooltips) */
export const STARS = [1, 2, 3, 4, 5] as const;
export const STAR_LABEL: Record<(typeof STARS)[number], string> = {
  1: 'Per niente', 2: 'Poco', 3: 'Così così', 4: 'Mi piace', 5: 'Moltissimo',
};

/** The score a posting should have had for its stars: «Molto adatto» for 4–5, «Adatto» for 3, «Poco adatto» for 1–2 */
export const starsLevel = (stars: number): Level => (stars >= 4 ? 'high' : stars === 3 ? 'mid' : 'low');
/** «Quanto l'AI ti capisce»: how many of the newest star ratings are compared with the scores they had */
export const AGREEMENT_WINDOW = 30;
/** Fewer star ratings than this say nothing yet */
export const AGREEMENT_MIN = 10;

/** The chips of «Perché? (facoltativo)», in the order shown */
export const RATING_REASONS: readonly RatingReason[] = [
  'far', 'low-pay', 'hours', 'not-my-job', 'contract', 'company', 'like-role', 'near-home', 'good-pay',
];
export const RATING_REASON_LABEL: Record<RatingReason, string> = {
  'far': 'Troppo lontano',
  'low-pay': 'Stipendio basso',
  'hours': 'Orari / turni',
  'not-my-job': 'Non è il mio lavoro',
  'contract': 'Contratto',
  'company': 'Azienda',
  'like-role': 'Mi piace il ruolo',
  'near-home': 'Vicino a casa',
  'good-pay': 'Buono stipendio',
};
/** Which ratings a reason fits: a low one (1-2 stars, a hidden posting), a high one (4-5), or either */
const REASON_SIDE: Record<RatingReason, 'low' | 'high' | 'any'> = {
  'far': 'low', 'low-pay': 'low', 'hours': 'any', 'not-my-job': 'low', 'contract': 'any', 'company': 'any',
  'like-role': 'high', 'near-home': 'high', 'good-pay': 'high',
};

/** The chips offered for a rating (null stars: a posting hidden with «Non mi interessa»); 3 stars gets them all */
export function reasonsFor(stars: number | null): RatingReason[] {
  const side = stars === null || stars <= 2 ? 'low' : stars >= 4 ? 'high' : null;
  return RATING_REASONS.filter((r) => side === null || REASON_SIDE[r] === 'any' || REASON_SIDE[r] === side);
}

/** Longest note to a rating, in characters */
export const RATING_NOTE_MAX = 200;

/** «Impara dai tuoi voti» when the profile doesn't say: every this many new ratings */
export const RELEARN_EVERY = 10;

/** A profile's «Impara dai tuoi voti», every how many new ratings (0: «Mai», the ratings don't change the scores) */
export const relearnEvery = (profile: { relearnEvery?: number }): number => profile.relearnEvery ?? RELEARN_EVERY;

/** «Cosa l'AI ha imparato dai tuoi voti»: how many items each list may hold (the AI's and the user's alike), how long each one */
export const TASTE_LIMITS = { likes: 5, dislikes: 5, dealBreakers: 3, length: 160 } as const;

// ---- Places: «Posizione sbagliata?» and Stato's distances (#110) ------------------------------------------

/** Scored postings from here get their workplace looked up in the background, and Stato counts how their distances stand */
export const PLACE_MIN_SCORE = 50;
/** Longest right address and note of a «Posizione sbagliata?» report, in characters */
export const PLACE_REPORT_LIMITS = { address: 200, note: 500 } as const;
/** A report looked at in Stato is kept this long */
export const PLACE_REPORT_KEPT_DAYS = 90;

// ---- Signing in (AUTH_MODE=household) ----------------------------------------------------------------

/** A PIN: 4 to 8 digits */
export const PIN_PATTERN = /^\d{4,8}$/;
/** Longest name of a person, in characters */
export const PERSON_NAME_MAX = 40;
/** A session lasts this long since it was last used (a phone stays signed in) */
export const SESSION_DAYS = 60;

/** A person's name as typed, tidied, or an Italian error */
export function personName(raw: unknown): string | { error: string } {
  const name = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
  if (!name) return { error: 'Scrivi un nome' };
  if (name.length > PERSON_NAME_MAX) return { error: `Il nome può avere al massimo ${PERSON_NAME_MAX} caratteri` };
  return name;
}

/** A PIN as typed: null for none, or an Italian error */
export function pinInput(raw: unknown): string | null | { error: string } {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw !== 'string' || !PIN_PATTERN.test(raw)) return { error: 'Il PIN è fatto di 4-8 cifre' };
  return raw;
}

/** Impostazioni → «Autobus»: at most this many bus timetables at once (a town's buses, the suburban ones, the trains) */
export const TRANSIT_MAX_FEEDS = 5;
