import {
  ANY_WORK, APP_STAGE_LABEL, companyParts, followUpDue, formatKm, inboxCutoff, passesQuick, passesWork, placeName, QUICK_FILTERS, quickWith,
  SCORE_GREAT, SCORE_LABEL, showDistance, travelMinutes, TRUST_LABEL, TRUST_MIN, usesTransit, usesTravel, waitingSince, type WorkFilters,
} from '../../../../shared/rules.ts';
import { interviewAhead } from '../../../../shared/interview.ts';
import { refusedByCloud } from '../../../../shared/cloudAi.ts';
import { aggregatorOf, SOURCE_LABEL } from '../../../../shared/sources.ts';
import { payRank, underMinNet } from '../../../../shared/pay.ts';
import type { Activity, Bucket, ListSort, Match, Profile, QuickFilter } from '../api.ts';
import { DEFAULT_MIN_SCORE } from './constants.ts';
import { deadlineTag, expiredTag, openCheckTag, today, type CardTag } from './expiry.ts';
import { capitalize, clipWords, clock, plural, timeAgo } from './format.ts';
import { daysAgo, shortWhen } from './interview.ts';
import { listLabel, type JobList } from './nav.ts';

/**
 * What the default filters hide in «Da vedere», in words for its empty state (#248): «12 hanno un punteggio più
 * basso e 2 sembrano poco affidabili»; null when they hide nothing
 */
export function hiddenWords(score: number, fluff: number): string | null {
  const parts = [
    score > 0 && `${score} ${score === 1 ? 'ha' : 'hanno'} un punteggio più basso`,
    fluff > 0 && `${fluff} ${fluff === 1 ? 'sembra poco affidabile' : 'sembrano poco affidabili'}`,
  ].filter(Boolean);
  return parts.length ? parts.join(' e ') : null;
}

/**
 * What an empty «Da vedere» says, from the live activity (#159): a search running (a new profile's first one starts at
 * once), when the next one is, or that no source is on, so Job Radar isn't searching at all. Without the activity yet,
 * just that there is nothing. What the default filters hide (`hide`: the low scores, the doubtful postings) is said
 * first, so the list isn't taken for empty (#248): `hidden` is then true, and the page offers «Mostrali»
 */
export function emptyInbox(
  a: Activity | undefined, now = Date.now(), hide: { score: number; fluff: number } = { score: 0, fluff: 0 },
): { text: string; noSource: boolean; hidden: boolean } {
  const words = hiddenWords(hide.score, hide.fluff);
  const hidden = words !== null;
  const none = hidden ? `Nessun annuncio adatto per ora: ${words}.` : 'Nessun annuncio da vedere per ora.';
  if (!a) return { text: none, noSource: false, hidden };
  if (a.searching.length > 0) {
    const text = hidden ? `${none} Sto cercando altri annunci adesso.` : 'Sto cercando annunci adesso: compaiono qui appena arrivano.';
    return { text, noSource: false, hidden };
  }
  if (a.nextSearchAt) {
    const soon = Date.parse(a.nextSearchAt) - now < 60_000;
    return { text: `${none} Prossima ricerca ${soon ? 'tra poco' : `alle ${clock(a.nextSearchAt)}`}.`, noSource: false, hidden };
  }
  const off = 'Nessuna fonte di annunci è accesa, quindi Job Radar non sta cercando.';
  return { text: hidden ? `${none} ${off}` : off, noSource: true, hidden };
}

/** Jobs found before this leave "Da vedere" for the archive (a list passes one `now` to every job: worked out once) */
let cutoff = { now: Number.NaN, iso: '' };
function oldBefore(now: number): string {
  if (now !== cutoff.now) cutoff = { now, iso: inboxCutoff(now) };
  return cutoff.iso;
}

/** The list a job is in at `now` (the server files the archive's lists the same way: listArchive in db.ts) */
export function bucket(m: Match, now = Date.now()): Bucket {
  if (m.userState !== 'new') return m.userState;
  if (m.status === 'filtered') return 'filtered';
  return m.firstSeenAt < oldBefore(now) ? 'old' : 'inbox';
}

/** In the lists the server sends whole (saved, applied, "Da vedere"); the archive's come page by page */
export function listedWhole(m: Match, now = Date.now()): boolean {
  const b = bucket(m, now);
  return b === 'inbox' || b === 'saved' || b === 'applied';
}

/** The date a card shows: when it was posted, else when it was found */
export const dateOf = (m: Match) => m.postedAt ?? m.firstSeenAt;

/** Not judged unreliable (no trust yet counts as trusted) */
export const trusted = (m: Match): boolean => m.trust === null || m.trust >= TRUST_MIN;

/**
 * Why a posting has no score, in plain words (#160); the AI's error as it came goes behind «Dettagli tecnici». One
 * still to see or saved is tried again with the next day's retry, except one Claude refused (it would refuse again).
 */
export function scoreErrorText(m: Pick<Match, 'error' | 'userState'>): string {
  if (refusedByCloud(m.error)) return "L'AI su internet non ha voluto valutare questo annuncio: puoi aprirlo e leggerlo lo stesso.";
  const retry = m.userState === 'new' || m.userState === 'saved';
  return `L'AI non è riuscita a valutare questo annuncio. ${retry ? 'Riprovo domani; intanto puoi' : 'Puoi'} aprirlo e leggerlo.`;
}

/** Scored "Molto adatto" and not suspicious */
export const isGreat = (m: Match): boolean => m.status === 'scored' && (m.score ?? 0) >= SCORE_GREAT && trusted(m);

/** Scored jobs by score first, then the ones still waiting, then errors */
export function order(m: Match): number {
  if (m.status === 'scored') return 1000 + (m.score ?? 0);
  if (m.status === 'pending') return 500;
  return 0;
}

/** A pending match put off until later (not next in the AI queue): the time it is retried */
export function deferredUntil(m: Match, now = Date.now()): Date | undefined {
  if (m.status !== 'pending' || !m.retryAfter) return undefined;
  const at = new Date(m.retryAfter);
  return at.getTime() > now ? at : undefined;
}

/**
 * What the clock changes on a card: how long ago it was posted, whether it waits for a retry, the day for a posting
 * with a last day to apply, how long an application has waited or how near its interview is (JobCard redraws on a tick
 * only when this does)
 */
export const cardClock = (m: Match, now: number): string => [
  timeAgo(m.postedAt ?? m.firstSeenAt, now), deferredUntil(m, now)?.getTime(), m.applyBy && today(now), applicationTag(m, 1, now)?.text,
].join('|');

// ---- A card's bands (#248): what decides (title, one status tag, company, place, pay), why, what to do ----------

/** A posting not acted on yet, or saved, can be marked as no longer open (an application keeps its own state) */
export const canExpire = (m: Pick<Match, 'userState'>): boolean => m.userState === 'new' || m.userState === 'saved';

/**
 * The one status tag on its own line under a card's title, what stops you first: in «Scaduti» why it is there, else
 * that its source no longer finds it («Forse scaduto»), its last day to apply, and last «Nuovo» (new since the last
 * visit: the line over the new ones says it too). `tone`: 'attention' amber (it needs you), 'urgent' filled amber (the
 * last day), 'closed' a neutral outline (no longer open, or maybe not; an application you have nothing to do for). `alsoNew`: «Nuovo» gave its place to a stop
 * tag, so screen readers hear it after it (the line over the new ones is only for the eyes). `deadline`: the last day
 * to apply, when «Forse scaduto» took the place (a search can miss a posting still open: its last day still counts)
 */
export interface StatusTag extends ToneTag {
  alsoNew: boolean;
  deadline: ToneTag | null;
}
interface ToneTag extends CardTag {
  tone: 'attention' | 'urgent' | 'closed';
}

/** The last day to apply as a tag, amber until it, filled amber on it, neutral after it */
function deadlineStatus(m: Match, now: number): ToneTag | null {
  const deadline = deadlineTag(m, now);
  if (!deadline || !m.applyBy) return null;
  const t = today(now);
  return { ...deadline, tone: m.applyBy > t ? 'attention' : m.applyBy === t ? 'urgent' : 'closed' };
}

export function statusTag(m: Match, now: number, isNew: boolean): StatusTag | null {
  const expired = expiredTag(m, now);
  if (expired) return { ...expired, tone: 'closed', alsoNew: false, deadline: null };
  const deadline = deadlineStatus(m, now);
  const checked = openCheckTag(m, now);
  if (checked?.gone) return { text: checked.text, title: checked.title, tone: 'closed', alsoNew: isNew, deadline };
  if (deadline) return { ...deadline, alsoNew: isNew, deadline: null };
  return isNew
    ? { text: 'Nuovo', title: "Arrivato dopo la tua ultima visita all'elenco", tone: 'attention', alsoNew: false, deadline: null }
    : null;
}

/** When an application was sent, by this device's calendar: «oggi», «ieri», «9 giorni fa» */
export const sentAgo = (at: string, now = Date.now()): string => daysAgo({ at }, now);

/**
 * Where an application stands, on its card: when its interview is, how long it has waited, in amber once it is time to
 * follow it up, or what came of it
 */
export function applicationTag(
  m: Pick<Match, 'userState' | 'application'>, followUpDays: number, now = Date.now(),
): Pick<ToneTag, 'text' | 'tone'> | null {
  const app = m.application;
  // One put back among the postings keeps its application, in case it was a mistake
  if (m.userState !== 'applied' || !app) return null;
  const next = interviewAhead(m, now);
  if (next) return { text: next.over ? "Com'è andato il colloquio?" : `Colloquio ${shortWhen(next.interview, now)}`, tone: 'attention' };
  const since = waitingSince(app);
  if (since === null) return { text: APP_STAGE_LABEL[app.stage], tone: 'closed' };
  const waited = app.stage === 'sent' ? `inviata ${sentAgo(since, now)}` : `colloquio fatto ${daysAgo(app.interview!, now)}`;
  return followUpDue(app, followUpDays, now) === null
    ? { text: capitalize(waited), tone: 'closed' }
    : { text: `Da sollecitare: ${waited}`, tone: 'attention' };
}

/** The line of a posting its source no longer finds, before its «Segna come scaduto» */
export const GONE_NOTE = "Forse non è più aperto: aprilo per controllare, e se non c'è più premi «Segna come scaduto».";

/**
 * The line by a posting's buttons, for one still to decide on or saved (an application keeps its state): once its page
 * was opened from here (`visited`, remembered in this browser) «Hai mandato il CV?» with «Ho inviato la candidatura»
 * and «Non c'è più: segna come scaduto»; for one its source no longer finds (`gone`), what to do about it. In the open
 * posting, else on its card. `apply`: with «Ho inviato la candidatura» (a saved posting has it among its buttons
 * already); `expire`: the words of the other button. Null: no line
 */
export function followUpLine(
  m: Pick<Match, 'userState'>, visited: boolean, gone: boolean,
): { note: string | null; apply: boolean; expire: string } | null {
  if (!canExpire(m)) return null;
  const isNew = m.userState === 'new';
  if (visited) return { note: isNew ? 'Hai mandato il CV?' : null, apply: isNew, expire: "Non c'è più: segna come scaduto" };
  if (gone) return { note: GONE_NOTE, apply: false, expire: 'Segna come scaduto' };
  return null;
}

/** How much of what a posting says about the employer it doesn't name fits on the card's company line */
const ABOUT_MAX = 50;

/**
 * The company line of a card (#248): the employer, or «Azienda non indicata» whenever the posting doesn't name it,
 * with what it says about it in short: «Azienda non indicata («importante azienda del settore…») · tramite
 * l'agenzia Atlas». It is the one place the card says it (the trust slot under the score doesn't). `about`: all of
 * what the posting says, for the tooltip, when the line had to cut it. Who published it as companyParts says (#243,
 * the words Telegram uses too)
 */
export function cardCompany(m: Pick<Match, 'employer' | 'employerAbout' | 'publisher'>): {
  who: string | null; via: string | null; about: string | null;
} {
  const { via } = companyParts(m);
  if (m.employer) return { who: m.employer, via, about: null };
  const said = m.employerAbout?.trim() || null;
  const short = said && clipWords(said, ABOUT_MAX);
  return {
    who: short ? `${TRUST_LABEL.unnamed} («${short}»)` : TRUST_LABEL.unnamed,
    via,
    about: said && short !== said ? said : null,
  };
}

/** Where a card's distance is measured to, for its tooltip */
function distanceTo(m: Pick<Match, 'workSource' | 'workArea' | 'distancePrecise'>): string {
  if (m.workSource === 'branch') return `fino al punto vendita dell'azienda più vicino a ${m.workArea ?? 'la zona indicata'}`;
  if (m.distancePrecise) return "fino alla sede dell'azienda";
  if (m.workArea) return `fino al centro di ${m.workArea}, la zona che l'annuncio indica (non dice dove di preciso)`;
  return "fino al centro del paese (l'annuncio non dice dove di preciso)";
}

/**
 * The distance on a card, short: «12 km», «~12 km» when the workplace is a guess. The whole sentence is in its tooltip
 * (distanceTip) and in «Tutti i dati» (homeDistanceText, as Telegram words it)
 */
export const distanceShort = (km: number, m: Pick<Match, 'distancePrecise'>): string => `${m.distancePrecise ? '' : '~'}${formatKm(km)}`;

/** The tooltip of a card's distance: the figure, measured to where, and that the road is longer */
export const distanceTip = (km: number, m: Pick<Match, 'workSource' | 'workArea' | 'distancePrecise'>): string =>
  `${m.distancePrecise ? '' : 'Circa '}${formatKm(km)} in linea d'aria da casa ${distanceTo(m)}: la strada da fare è più lunga.`;

/**
 * How far and how long, for a card and the open posting: the km where they mean something (not the centre of Milano for
 * someone living near it), the rough minutes by car and by bike for a profile that goes so (worked out here from the
 * straight line: the home position isn't sent anywhere), and whether the bus time is shown. The card shows the car
 * (else the bike) only without a bus time; «Tutti i dati» lists them all
 */
export function travelOf(m: Match, profile: Pick<Profile, 'travel' | 'home' | 'location'>): {
  km: number | null; car: number | null; bike: number | null; bus: boolean;
} {
  const km = showDistance(m, profile) ? m.distanceKm : null;
  return {
    km,
    car: km !== null && usesTravel(profile, 'car') ? travelMinutes(km, 'car') : null,
    bike: km !== null && usesTravel(profile, 'bike') ? travelMinutes(km, 'bike') : null,
    bus: m.busMinutes !== null && usesTransit(profile),
  };
}

/** The summary's count of the last day: «arrivati», as «nuovi» is the word for new since the last visit */
export const arrivedText = (n: number): string => `${plural(n, 'arrivato', 'arrivati')} nelle ultime 24 ore`;

/**
 * «Togli i filtri» (#248): the toolbar's filters without what narrowed the list (the kind of job, the zone, the
 * distance, how and where the job is done). The order, the minimum score and the doubtful postings stay as they are:
 * hidden by default, they say so with their own «mostra»; shown on request, they stay shown
 */
export const unnarrowed = <F extends WorkFilters & { track: string; place: string; maxKm: number }>(f: F): F =>
  ({ ...f, track: 'all', place: 'all', maxKm: 0, ...ANY_WORK });

/** Town or district of a job: the first part of its location ("Rho, Lombardia, Italia" -> "Rho") */
export const placeOf = (m: Match): string => placeName(m.location);

/** How many choices of a filter are in sight before «Mostra tutto» */
const FEW_CHOICES = 6;

/** The choices of a filter in sight: the first ones and the one that is on; all of them when one alone would be left out */
export const firstChoices = <T, O extends readonly [value: T, ...unknown[]]>(options: readonly O[], value: T): readonly O[] =>
  (options.length <= FEW_CHOICES + 1 ? options : options.filter(([v], i) => i < FEW_CHOICES || v === value));

export type Sort = ListSort;

/** The filters a list starts with: the low scores and the doubtful postings hidden, nothing else */
export const DEFAULT_FILTERS = {
  sort: 'score' as Sort, track: 'all', place: 'all', minScore: DEFAULT_MIN_SCORE, hideFluff: true, maxKm: 0, ...ANY_WORK,
};

/**
 * The order a list is in. Without an AI (#225) «Punteggio» means nothing: the nearest first when the profile has a
 * home, else the newest. Any other order chosen stays
 */
export const sortFor = (sort: Sort, noAi: boolean, home: boolean): Sort => (noAi && sort === 'score' ? (home ? 'near' : 'recent') : sort);

/**
 * The line under the controls of «Da vedere» for a profile with no AI at all (#225): there is no score, and in what order
 * the postings are (said only for the two a list without AI starts with)
 */
export function noAiText(sort: Sort): string {
  const order = sort === 'near' ? ', dal più vicino a casa' : sort === 'recent' ? ', dal più recente' : '';
  return `Senza un'AI gli annunci non hanno un punteggio: qui trovi tutti quelli che rispettano le regole del profilo${order}.`;
}

/**
 * Compares two numbers that may be missing, the missing ones last: `dir` 1 puts the smaller first (a distance),
 * -1 the larger first (a pay); 0 when both are alike or both missing, so the next rule decides
 */
function lastIfNull(a: number | null, b: number | null, dir: 1 | -1): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  return (a - b) * dir;
}

/** «Come si lavora», «Paese», «Lingue» (#223): left out, any */
export interface Filters extends Partial<WorkFilters> {
  bucket: Bucket;
  sort: Sort;
  /** Inbox jobs first seen after this are listed first, as new since the last visit */
  since: string | null;
  /**
   * The profile has no AI at all (#225): its postings not scored yet are listed and counted like the others in «Da
   * vedere», instead of waiting folded for a score that won't come
   */
  noAi?: boolean;
  minScore: number;
  /** The profile's «Netto minimo» (#266): in «Più adatti prima», the postings that write less go after the others */
  minNet?: number;
  track: string;
  place: string;
  hideFluff: boolean;
  /** Max distance from home in km, 0 = any (jobs with no known distance always pass) */
  maxKm: number;
  /** Only the jobs sent to Telegram */
  sentOnly?: boolean;
  /** Quick filters on: only the jobs that pass all of them */
  quick?: readonly QuickFilter[];
  /**
   * Jobs opened in this visit: still listed when a new score puts them under minScore or the trust filter, and
   * still in "Da vedere" when their INBOX_DAYS run out meanwhile
   */
  keep?: ReadonlySet<string>;
  /** The time the lists are worked out for (jobs leave "Da vedere" as it passes) */
  now?: number;
  /** The profile's days before an application is due a follow-up: «Candidature» lists the due ones after the interviews to come */
  followUpDays?: number;
  /**
   * Applications followed up or put off in this visit: still listed with the due ones until the next visit, so the
   * card and its message don't jump away under the hand that pressed the button
   */
  heldDue?: ReadonlySet<string>;
}

export interface Filtered {
  list: Match[];
  /**
   * "Da vedere" only: the postings the AI hasn't scored yet, listed after the others and folded under one
   * line (unfoldPending); they are not in `list`, `fresh` or the tab's count. Empty without an AI (`noAi`)
   */
  pending: Match[];
  /** How many jobs at the top of the list are new since the last visit */
  fresh: number;
  /** Jobs that pass every other filter but score below minScore: what a minimum of 0 would add */
  hiddenByScore: number;
  /** Jobs that pass every other filter but look unreliable: what showing the doubtful ones would add */
  hiddenFluff: number;
  /** Jobs that are both: they show up only without either filter */
  hiddenBoth: number;
}

/** Apply every filter in one pass, counting what the score and trust filters hide */
export function filterMatches(matches: Match[], f: Filters): Filtered {
  const inbox = f.bucket === 'inbox';
  const list: Match[] = [];
  const pending: Match[] = [];
  let hiddenByScore = 0;
  let hiddenFluff = 0;
  let hiddenBoth = 0;
  const now = f.now ?? Date.now();
  const work: WorkFilters = { mode: f.mode ?? ANY_WORK.mode, country: f.country ?? ANY_WORK.country, lang: f.lang ?? ANY_WORK.lang };
  for (const m of matches) {
    const b = bucket(m, now);
    if (b !== f.bucket && !(b === 'old' && inbox && f.keep?.has(m.jobId))) continue;
    if (f.track !== 'all' && m.track !== f.track) continue;
    if (f.place !== 'all' && placeOf(m) !== f.place) continue;
    if (f.maxKm > 0 && m.distanceKm !== null && m.distanceKm > f.maxKm) continue;
    if (!passesWork(m, work)) continue;
    if (f.sentOnly && !m.notifiedAt) continue;
    if (f.quick && !passesQuick(m, f.quick)) continue;
    // Not scored yet: after the list, folded (no score or trust to filter on), unless the profile has no AI to
    // score it. A posting opened in this visit stays: scored while its details are being read, it doesn't vanish
    // with them. One sent to Telegram is always found with «Su Telegram», even if a later rescore put it
    // under the filters (otherwise the filters apply to it like to any other)
    if (inbox && m.status === 'pending' && !f.noAi) pending.push(m);
    else if (f.keep?.has(m.jobId) || (m.notifiedAt && f.sentOnly)) list.push(m);
    else {
      const low = inbox && m.status === 'scored' && (m.score ?? 0) < f.minScore;
      const fluff = inbox && f.hideFluff && m.trust !== null && m.trust < TRUST_MIN;
      if (low && fluff) hiddenBoth++;
      else if (low) hiddenByScore++;
      else if (fluff) hiddenFluff++;
      else list.push(m);
    }
  }
  const isNew = (m: Match) => inbox && f.since !== null && m.firstSeenAt > f.since;
  // Under the profile's «Netto minimo» after the others, only in this order (#266); same score: the posting that
  // names its employer first
  const under = (m: Match) => Number(underMinNet(m, f.minNet) !== null);
  const byFit = (a: Match, b: Match) => under(a) - under(b) || byScore(a, b);
  const byScore = (a: Match, b: Match) => order(b) - order(a) || Number(Boolean(b.employer)) - Number(Boolean(a.employer))
    || b.firstSeenAt.localeCompare(a.firstSeenAt);
  const sentAt = (m: Match) => m.application?.at ?? m.firstSeenAt;
  const due = (m: Match) => f.heldDue?.has(m.jobId)
    || (f.followUpDays !== undefined && m.application !== null && followUpDue(m.application, f.followUpDays, now) !== null);
  // The interviews to come, the nearest first; then what waits for you (how one went, an answer to ask for)
  const turn = (m: Match) => {
    const next = interviewAhead(m, now);
    return next && !next.over ? 0 : next || due(m) ? 1 : 2;
  };
  const byOrder = f.bucket === 'applied'
    // Then the newest application
    ? (a: Match, b: Match) => turn(a) - turn(b)
      || (turn(a) === 0 ? a.application!.interview!.at.localeCompare(b.application!.interview!.at) : sentAt(b).localeCompare(sentAt(a)))
    : f.sort === 'recent'
    ? (a: Match, b: Match) => dateOf(b).localeCompare(dateOf(a))
    : f.sort === 'pay'
    // No yearly figure: after every job that has one; then the better fit
    ? (a: Match, b: Match) => lastIfNull(payRank(a.pay), payRank(b.pay), -1) || byScore(a, b)
    : f.sort === 'near'
    // No distance (remote, or the place isn't known): after every job that has one; then the better fit
    ? (a: Match, b: Match) => lastIfNull(a.distanceKm, b.distanceKm, 1) || byScore(a, b)
    : f.sort === 'stars'
    // Your stars, the most first; the same stars, or none, as the better fit
    ? (a: Match, b: Match) => (b.rating?.stars ?? 0) - (a.rating?.stars ?? 0) || byScore(a, b)
    : byFit;
  list.sort((a, b) => Number(isNew(b)) - Number(isNew(a)) || byOrder(a, b));
  pending.sort(byOrder);
  const fresh = list.filter(isNew).length;
  return { list, pending, fresh, hiddenByScore, hiddenFluff, hiddenBoth };
}

/** How many postings the minimum score and the trust filter hide, together */
export const hiddenOf = (h: Filtered): number => h.hiddenByScore + h.hiddenFluff + h.hiddenBoth;

/** «Mostrali»: the filters with all that is hidden shown, taking off only the ones that hide something */
export const revealed = <F extends { minScore: number; hideFluff: boolean }>(f: F, h: Filtered): F => ({
  ...f,
  minScore: h.hiddenByScore + h.hiddenBoth > 0 ? 0 : f.minScore,
  hideFluff: f.hideFluff && h.hiddenFluff + h.hiddenBoth === 0,
});

/**
 * The two buttons under the title of «Da vedere»: how many postings each shows, or, once it has (`shown`), hides again.
 * `floor`: the minimum score to go back to. The same number both ways, also with some of them opened in this visit
 */
export function hiddenToggles(matches: Match[], f: Filters, floor: number): Record<'low' | 'fluff', { n: number; shown: boolean }> {
  return {
    low: { n: filterMatches(matches, { ...f, minScore: floor }).hiddenByScore, shown: f.minScore < floor },
    fluff: { n: filterMatches(matches, { ...f, hideFluff: true }).hiddenFluff, shown: !f.hideFluff },
  };
}

/**
 * How many jobs of the list each quick filter keeps, with the ones already on, but not the one it would turn off
 * (the archive's: listArchive)
 */
export function quickCounts(matches: Match[], f: Filters): Record<QuickFilter, number> {
  const list = filterMatches(matches, { ...f, quick: [] }).list;
  const on = f.quick ?? [];
  return Object.fromEntries(QUICK_FILTERS.map((k) => [k, list.filter((m) => passesQuick(m, quickWith(on, k))).length])) as
    Record<QuickFilter, number>;
}

/**
 * The title over a list: what is in it and what needs you, «7 annunci da vedere, 5 molto adatti» («7 da vedere, …» on a
 * narrow screen: `short`), «3 candidature, 1 da sollecitare». With nothing in it, its name: the page under it says why
 */
export function listHeadline(
  list: JobList, n: { shown: number; great: number; saved: number; applied: number; due: number }, short = false,
): string {
  if (list === 'inbox' && n.shown > 0) {
    const great = SCORE_LABEL.high.toLowerCase();
    return `${short ? n.shown : plural(n.shown, 'annuncio', 'annunci')} da vedere`
      + (n.great > 0 ? `, ${plural(n.great, great, great.replace(/o$/, 'i'))}` : '');
  }
  if (list === 'saved' && n.saved > 0) return plural(n.saved, 'annuncio salvato', 'annunci salvati');
  if (list === 'applied' && n.applied > 0) return plural(n.applied, 'candidatura', 'candidature') + (n.due > 0 ? `, ${n.due} da sollecitare` : '');
  return listLabel(list);
}

/** How the search is going, under the title of «Candidature»: the applications by stage */
export function stagesText(matches: Match[]): string[] {
  const n = { sent: 0, reply: 0, interview: 0, offer: 0, no: 0 };
  for (const m of matches) if (m.userState === 'applied') n[m.application?.stage ?? 'sent']++;
  return [
    n.sent && `${n.sent} in attesa di risposta`,
    n.reply && `${n.reply} con risposta`,
    n.interview && plural(n.interview, 'colloquio', 'colloqui'),
    n.offer && plural(n.offer, 'proposta', 'proposte'),
    n.no && plural(n.no, 'non andata', 'non andate'),
  ].filter((s) => typeof s === 'string');
}

/**
 * Numbers for the lines above the list, counting only what the list shows (the score filter and, with
 * `hideFluff`, the trust one, as filterMatches): very good ones (not suspicious, and none without an AI: `noAi`),
 * arrived in the last day (the ones still waiting for the AI have their own line, except without one); and the ones
 * sent, found with «Su Telegram» whatever the filters
 */
export function summarize(
  matches: Match[], minScore: number, hideFluff: boolean, now = Date.now(), noAi = false,
): { great: number; today: number; sent: number } {
  const dayAgo = new Date(now - 86_400_000).toISOString();
  let great = 0;
  let today = 0;
  let sent = 0;
  for (const m of matches) {
    if (bucket(m, now) !== 'inbox') continue;
    if (m.notifiedAt) sent++;
    if (m.status === 'pending' && !noAi) continue;
    if (m.status === 'scored' && ((m.score ?? 0) < minScore || (hideFluff && m.trust !== null && m.trust < TRUST_MIN))) continue;
    if (!noAi && isGreat(m)) great++;
    if (m.firstSeenAt >= dayAgo) today++;
  }
  return { great, today, sent };
}

/**
 * How many postings «Da vedere» lists before any filter is touched, for the header: not the ones in valutazione (but
 * those of a profile with no AI to score them)
 */
export const inboxCount = (matches: Match[], noAi: boolean, now = Date.now()): number =>
  filterMatches(matches, { bucket: 'inbox', since: null, ...DEFAULT_FILTERS, now, noAi }).list.length;

/** The plain totals of Salvati and Candidature in the header, and the applications waiting for a follow-up */
export function tabCounts(matches: Match[], followUpDays: number, now = Date.now()): { saved: number; applied: number; due: number } {
  let saved = 0;
  let applied = 0;
  let due = 0;
  for (const m of matches) {
    if (m.userState === 'saved') saved++;
    else if (m.userState === 'applied') {
      applied++;
      if (followUpDue(m.application, followUpDays, now) !== null) due++;
    }
  }
  return { saved, applied, due };
}

/**
 * The postings in valutazione shown under their line: all of them once unfolded, else only the ones opened in
 * this visit or just added by hand (`kept`); `folded` is how many the line stands for
 */
export function unfoldPending(pending: Match[], kept: ReadonlySet<string>, open: boolean): { shown: Match[]; folded: number } {
  const shown = open ? pending : pending.filter((m) => kept.has(m.jobId));
  return { shown, folded: open ? pending.length : pending.length - shown.length };
}

export interface ListItem {
  m: Match;
  /** After the first posting of an anonymous publisher: how many more of its postings are folded */
  more?: { key: string; publisher: string; count: number };
}

/**
 * Postings that don't name the employer, by the same publisher (an agency or a job site), are folded
 * under the best one: twenty anonymous postings of one recruiter don't push everything else down.
 * `open` lists the publishers the user unfolded; the postings `kept` (opened in this visit) are never folded.
 */
export function foldPublishers(list: Match[], open: ReadonlySet<string>, kept: ReadonlySet<string> = new Set()): ListItem[] {
  const best = new Map<string, ListItem>();
  const items: ListItem[] = [];
  for (const m of list) {
    const key = m.publisher && !m.employer && !open.has(m.publisher.toLowerCase()) ? m.publisher.toLowerCase() : null;
    const over = key ? best.get(key) : undefined;
    if (over && !kept.has(m.jobId)) {
      over.more = { key: key!, publisher: over.m.publisher!, count: (over.more?.count ?? 0) + 1 };
      continue;
    }
    const item: ListItem = { m };
    if (key && !over) best.set(key, item);
    items.push(item);
  }
  return items;
}

/**
 * What is drawn of a long list: the first `limit` cards, down to the last one already on the page (`onPage`: others arrive
 * above it) and, after the button for more, what was asked for further down: the ones opened in this visit (`kept`), which
 * take the focus back, and those of a publisher unfolded there (`open`)
 */
export function firstCards(
  items: ListItem[], limit: number, kept: ReadonlySet<string>, onPage: ReadonlySet<string> = new Set(), open: ReadonlySet<string> = new Set(),
): { cards: ListItem[]; far: ListItem[] } {
  const first = Math.max(limit, items.findLastIndex(({ m }) => onPage.has(m.jobId)) + 1);
  const asked = ({ m }: ListItem) => kept.has(m.jobId) || (!m.employer && open.has(m.publisher?.toLowerCase() ?? ''));
  return { cards: items.slice(0, first), far: items.slice(first).filter(asked) };
}

/**
 * A posting the source took from a site that only gathers other sites' postings (freehire's from WhatJobs): its link
 * leads there, not to the employer, and the offer there may read differently or be gone. Null for any other posting.
 */
export function viaNote(m: Pick<Match, 'source' | 'via' | 'company'>): string | null {
  const site = aggregatorOf(m.via);
  if (!site) return null;
  const source = SOURCE_LABEL[m.source] ?? m.source;
  return `${source} l'ha preso da ${site}, un sito che raccoglie annunci di altri siti: «Apri sul sito» porta lì, dove `
    + `l'offerta può essere scritta in un altro modo o non esserci più.${m.company ? ` Se non la trovi, cercala sul sito di ${m.company}.` : ''}`;
}
