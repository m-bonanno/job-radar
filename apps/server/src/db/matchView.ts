import type { SQLInputValue } from 'node:sqlite';
import {
  cleanPlace, COMPANY_WINDOW_DAYS, employerOf, filterText, filtersWork, inboxCutoff, isExcerptText, POSTING_LANGUAGES, QUICK_FILTER_EXCLUDES, QUICK_FILTERS, quickWith,
  type WorkFilters,
} from '../../../../shared/rules.ts';
import { payView } from '../../../../shared/pay.ts';
import { listedApplyBy, listedClosedAt, listedOpenCheck } from './expiry.ts';
import type {
  AppStage, ArchiveBucket, Asked, ArchivePage, Bucket, CompanyInfo, CoverLetter, Interview, InterviewPrep, FilterKind, JobFacts, ListSort, Match, PostingLanguage,
  OpenCheck, QuickFilter,
} from '../../../../shared/types.ts';
import { extractContacts } from '../../../../shared/contacts.ts';
import type { MatchStatus, SourceId, UserState } from '../types.ts';
import { db } from './connection.ts';
import { workplaceOf } from './functions.ts';
import { ratingOfRow } from './ratings.ts';
import { TIME_ZONE } from '../time.ts';
import { countryOf, workModeOf } from '../workTags.ts';

// A match as the UI shows it (Match: the job, its employer, the score, the state, the workplace), and the lists
// it is read in: "Da vedere", saved jobs and applications, the archive page by page, alerts

// Columns of the job shown with a match (not the description: that is loaded on demand)
// (the last day to apply, when it closed and whether its source still lists it are read through the posting's
// copies: db/expiry.ts)
const JOB_COLS = `j.source, j.title, j.company, j.location, j.url, j.posted_at, j.salary, j.contract, j.first_seen_at,
  ${listedApplyBy()} AS apply_by, ${listedClosedAt()} AS closed_at, ${listedOpenCheck()} AS open_check,
  j.part_time, j.via, j.posting_address, j.posting_lat, j.place_name, j.facts, j.full_text, length(trim(coalesce(j.description, ''))) AS description_len,
  jr_lang(j.description) AS posting_lang, jr_asked(j.title, j.description) AS asked`;
// Company columns used for the workplace (b: the employer's branch near the place the posting names)
const COMPANY_COLS = `c.address AS company_address, c.found AS company_found, c.lat AS company_lat, ci.info AS company_info,
  c.site_address AS company_site_address, c.site_lat AS company_site_lat,
  b.address AS branch_address, b.found AS branch_found, b.lat AS branch_lat`;
// The profile's rating of the job («Ti piace?»), from the ratings table joined as rt
const RATING_COLS = 'rt.stars AS rating_stars, rt.reasons AS rating_reasons, rt.note AS rating_note, rt.rated_at AS rating_at';
const RATING_JOIN = 'LEFT JOIN ratings rt ON rt.profile_id = m.profile_id AND rt.job_id = m.job_id';
const companySince = () => new Date(Date.now() - COMPANY_WINDOW_DAYS * 86_400_000).toISOString();

export type MatchView = Match;

/** Matches with their job, company address and how many postings the company published recently */
function selectViews(where: string, tail: string, params: SQLInputValue[]): MatchView[] {
  const rows = db.prepare(
    `WITH recent AS (
       SELECT company_norm, COUNT(*) AS n FROM jobs
       WHERE company_norm IS NOT NULL AND duplicate_of IS NULL AND first_seen_at >= ?
       GROUP BY company_norm
     )
     SELECT m.*, ${JOB_COLS}, ${COMPANY_COLS}, ${RATING_COLS}, r.n AS company_postings
     FROM matches m
     JOIN jobs j ON j.id = m.job_id
     LEFT JOIN companies c ON c.key = j.company_key LEFT JOIN companies b ON b.key = j.branch_key
     LEFT JOIN company_info ci ON ci.key = j.company_key
     LEFT JOIN recent r ON r.company_norm = j.company_norm
     ${RATING_JOIN}
     WHERE ${where} ${tail}`,
  ).all(companySince(), ...params) as Record<string, unknown>[];
  return rows.map((r) => toView(r));
}

/**
 * The lists the UI holds whole: every saved job and application, and "Da vedere" (new, not filtered, first
 * seen in the last INBOX_DAYS days, sent to Telegram or not). The archive is paged: listArchive().
 */
export function listMatches(profileId: string, at = Date.now()): MatchView[] {
  return selectViews(
    `m.profile_id = ? AND (m.user_state IN ('saved', 'applied')
       OR (m.user_state = 'new' AND m.status <> 'filtered' AND j.first_seen_at >= ?))`,
    'ORDER BY j.first_seen_at DESC',
    [profileId, inboxCutoff(at)],
  );
}

/** One list in SQL, as the UI's bucket() files a match */
function bucketWhere(bucket: Bucket, at: number): [string, SQLInputValue[]] {
  if (bucket === 'inbox') return [`m.user_state = 'new' AND m.status <> 'filtered' AND j.first_seen_at >= ?`, [inboxCutoff(at)]];
  if (bucket !== 'filtered' && bucket !== 'old') return [`m.user_state = ?`, [bucket]];
  if (bucket === 'filtered') return [`m.user_state = 'new' AND m.status = 'filtered'`, []];
  return [`m.user_state = 'new' AND m.status <> 'filtered' AND j.first_seen_at < ?`, [inboxCutoff(at)]];
}

/** Jobs in each archive list of a profile */
export function archiveCounts(profileId: string, at = Date.now()): Record<ArchiveBucket, number> {
  const r = db.prepare(
    `SELECT COALESCE(SUM(m.user_state = 'hidden'), 0) AS hidden,
            COALESCE(SUM(m.user_state = 'expired'), 0) AS expired,
            COALESCE(SUM(m.user_state = 'new' AND m.status = 'filtered'), 0) AS filtered,
            COALESCE(SUM(m.user_state = 'new' AND m.status <> 'filtered' AND j.first_seen_at < ?), 0) AS old
     FROM matches m JOIN jobs j ON j.id = m.job_id WHERE m.profile_id = ?`,
  ).get(inboxCutoff(at), profileId) as Record<ArchiveBucket, number>;
  return { hidden: r.hidden, expired: r.expired, old: r.old, filtered: r.filtered };
}

export interface ArchiveQuery {
  /** The archive's, or any for the header's search */
  bucket: Bucket;
  sort: ListSort;
  /** A track id, 'other', or 'all' / undefined for any */
  track?: string;
  /** A place as placeName() writes it, or 'all' / undefined for any */
  place?: string;
  /** Max distance from home in km, 0 = any (jobs with no known distance always pass) */
  maxKm?: number;
  /** Words to look for (searcher), in the posting's text too */
  query?: string;
  /** Quick filters on: only the jobs that pass all of them */
  quick?: readonly QuickFilter[];
  /** «Come si lavora», «Paese», «Lingue» (#223): undefined, any */
  work?: WorkFilters;
  offset: number;
  /** 0: only the counts */
  limit: number;
  /** The profile's «Netto minimo» (#266): in «Più adatti prima», the postings that write less go after the others */
  minNet?: number;
}

// The UI's orders: "Più adatti prima" (scored by score, then waiting, then the rest; same score: the posting
// that names its employer first), "Più recenti prima" (posted, else found), "Stipendio più alto prima" and
// "Più vicini prima" (the ones with no figure last; then as "Più adatti"), "Più stelle prima" (your stars, the
// most first; the same or none, as "Più adatti"). The job id keeps pages stable.
const BY_SCORE = `CASE m.status WHEN 'scored' THEN 1000 + COALESCE(m.score, 0) WHEN 'pending' THEN 500 ELSE 0 END DESC,
          jr_named(j.title, j.company, j.facts) DESC, j.first_seen_at DESC, m.job_id`;
const PAY_RANK = 'jr_pay_rank(j.salary, j.facts, m.roles, j.title, j.contract, j.part_time)';
/** 1 when the posting's written pay leaves less than the profile's «Netto minimo» (the parameter), as the web's list */
const UNDER_MIN_NET = 'jr_under_min_net(j.salary, j.facts, m.roles, j.title, j.contract, j.part_time, ?)';
/** Where a posting has the words looked for (the parameter): searcher in shared/rules.ts */
const SEARCH_RANK = 'jr_search(j.title, j.company, j.location, j.facts, j.description, ?)';
const ARCHIVE_ORDER: Record<ListSort, string> = {
  score: BY_SCORE,
  recent: 'COALESCE(j.posted_at, j.first_seen_at) DESC, m.job_id',
  pay: `${PAY_RANK} IS NULL, ${PAY_RANK} DESC, ${BY_SCORE}`,
  near: `m.distance_km IS NULL, m.distance_km ASC, ${BY_SCORE}`,
  stars: `COALESCE(rt.stars, 0) DESC, ${BY_SCORE}`,
};

// The quick filters on the columns toView() works the same fields out of (functions.ts): 1 when a job passes
const QUICK_SQL: Record<QuickFilter, string> = {
  address: 'jr_address(m.work_lat, m.work_address, c.found, c.lat, c.address, j.company, j.posting_lat, j.posting_address, b.found, b.lat, b.address, c.site_lat, c.site_address)',
  employer: 'jr_named(j.title, j.company, j.facts)',
  pay: 'jr_pay_written(j.salary, j.facts)',
  // Your stars (ratings joined as rt): given, or not yet on a scored posting
  rated: '(rt.stars IS NOT NULL)',
  unrated: "(m.status = 'scored' AND rt.stars IS NULL)",
};

/** One page of an archive list, or of a search in any list, with the UI's filters, how many jobs the list has, and its places */
export function listArchive(profileId: string, q: ArchiveQuery, at = Date.now()): ArchivePage {
  const from = `FROM matches m JOIN jobs j ON j.id = m.job_id LEFT JOIN companies c ON c.key = j.company_key
    LEFT JOIN companies b ON b.key = j.branch_key ${RATING_JOIN}`;
  const [bucketSql, bucketParams] = bucketWhere(q.bucket, at);
  const base = `m.profile_id = ? AND ${bucketSql}`;
  const baseParams: SQLInputValue[] = [profileId, ...bucketParams];
  const where = [base];
  const params = [...baseParams];
  if (q.track && q.track !== 'all') {
    where.push('m.track = ?');
    params.push(q.track);
  }
  if (q.place && q.place !== 'all') {
    where.push('jr_place(j.location) = ?');
    params.push(q.place);
  }
  if (q.maxKm && q.maxKm > 0) {
    where.push('(m.distance_km IS NULL OR m.distance_km <= ?)');
    params.push(q.maxKm);
  }
  if (q.work && filtersWork(q.work)) {
    where.push('jr_work(j.facts, j.location, j.description, ?, ?, ?) = 1');
    params.push(q.work.mode, q.work.country, q.work.lang);
  }
  const text = q.query?.trim();
  if (text) {
    where.push(`${SEARCH_RANK} > 0`);
    params.push(text);
  }
  // The quick filters on that no other one turns off narrow the rows; the others («Con stelle», «Senza stelle») are
  // conditions on them, so each button can count what it would show (quickWith)
  const on = q.quick ?? [];
  const paired = (k: QuickFilter) => QUICK_FILTER_EXCLUDES[k] !== undefined;
  for (const k of QUICK_FILTERS) if (on.includes(k) && !paired(k)) where.push(`${QUICK_SQL[k]} = 1`);
  const filtered = where.join(' AND ');
  const passing = (ks: readonly QuickFilter[]) => ks.filter(paired).map((k) => `${QUICK_SQL[k]} = 1`).join(' AND ') || '1';
  const listed = passing(on);
  // How many jobs the list has, and how many of them each quick filter keeps
  const count = (cond: string) => `COALESCE(SUM(CASE WHEN ${cond} THEN 1 ELSE 0 END), 0)`;
  const sums = QUICK_FILTERS.map((k) => `${count(`${passing(quickWith(on, k))} AND ${QUICK_SQL[k]} = 1`)} AS ${k}`).join(', ');
  const { n: total, ...quickCounts } = db.prepare(`SELECT ${count(listed)} AS n, ${sums} ${from} WHERE ${filtered}`)
    .get(...params) as { n: number } & Record<QuickFilter, number>;
  // The page's ids first (a narrow sort), then their whole rows
  const floor = q.sort === 'score' && q.minNet ? q.minNet : null;
  // What the title, the company or the place says before what only the text does
  const order = `${text ? `${SEARCH_RANK} DESC, ` : ''}${floor ? `${UNDER_MIN_NET}, ` : ''}${ARCHIVE_ORDER[q.sort]}`;
  const ids = q.limit > 0
    ? (db.prepare(`SELECT m.job_id ${from} WHERE ${filtered} AND ${listed} ORDER BY ${order} LIMIT ? OFFSET ?`)
      .all(...params, ...(text ? [text] : []), ...(floor ? [floor] : []), q.limit, q.offset) as { job_id: string }[]).map((r) => r.job_id)
    : [];
  const views = new Map(ids.length
    ? selectViews('m.profile_id = ? AND m.job_id IN (SELECT value FROM json_each(?))', '', [profileId, JSON.stringify(ids)])
      .map((v) => [v.jobId, v])
    : []);
  const places = db.prepare(`SELECT jr_place(j.location) AS place, COUNT(*) AS n ${from} WHERE ${base} GROUP BY 1`)
    .all(...baseParams) as { place: string; n: number }[];
  return {
    matches: ids.map((id) => views.get(id)).filter((v) => v !== undefined),
    total,
    quickCounts,
    counts: archiveCounts(profileId, at),
    places: places.map((r): [string, number] => [r.place, r.n]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
  };
}

/** Places of every posting found for a profile, most frequent first (suggestions for the accepted zones) */
export function seenPlaces(profileId: string): string[] {
  return (db.prepare(
    `SELECT jr_place(j.location) AS place, COUNT(*) AS n FROM matches m JOIN jobs j ON j.id = m.job_id
     WHERE m.profile_id = ? AND trim(COALESCE(j.location, '')) <> '' GROUP BY 1 ORDER BY n DESC, place`,
  ).all(profileId) as { place: string }[]).map((r) => r.place);
}

/** How many postings each excluded word discarded (filters.ts), by word in lower case */
export function exclusionCounts(profileId: string): Record<string, number> {
  const rows = db.prepare(
    `SELECT filter_value AS word, COUNT(*) AS n FROM matches
     WHERE profile_id = ? AND filter_kind = 'keyword' GROUP BY filter_value`,
  ).all(profileId) as { word: string; n: number }[];
  const counts: Record<string, number> = {};
  for (const r of rows) {
    const word = r.word.toLowerCase();
    if (word) counts[word] = (counts[word] ?? 0) + r.n;
  }
  return counts;
}

/** How many postings each left-out language discarded (#260), for the profile's «Lingua degli annunci» */
export function languageExclusionCounts(profileId: string): Partial<Record<PostingLanguage, number>> {
  const rows = db.prepare(
    `SELECT filter_value AS lang, COUNT(*) AS n FROM matches
     WHERE profile_id = ? AND filter_kind IN ('language', 'foreign-language') GROUP BY filter_value`,
  ).all(profileId) as { lang: string; n: number }[];
  const counts: Partial<Record<PostingLanguage, number>> = {};
  for (const r of rows) if (POSTING_LANGUAGES.includes(r.lang as PostingLanguage)) counts[r.lang as PostingLanguage] = r.n;
  return counts;
}

/** Jobs that could still go out as alerts: scored from `minScore`, new, never sent, found since `since`; best first */
export function alertCandidates(profileId: string, since: string, minScore: number): MatchView[] {
  return selectViews(
    `m.profile_id = ? AND m.status = 'scored' AND m.user_state = 'new' AND m.notified_at IS NULL
       AND j.first_seen_at >= ? AND m.score >= ?`,
    'ORDER BY m.score DESC, j.first_seen_at DESC',
    [profileId, since, minScore],
  );
}

/**
 * The postings a profile with no AI may get in its daily summary (#225): found since `since`, not sent, still to see,
 * waiting for a score that won't come (`pending`: they passed the profile's rules). The nearest first when `near`
 * (the ones without a distance after them), else the newest
 */
export function unscoredCandidates(profileId: string, since: string, near: boolean): MatchView[] {
  return selectViews(
    `m.profile_id = ? AND m.status = 'pending' AND m.user_state = 'new' AND m.notified_at IS NULL AND j.first_seen_at >= ?`,
    `ORDER BY ${near ? 'm.distance_km IS NULL, m.distance_km, ' : ''}COALESCE(j.posted_at, j.first_seen_at) DESC, m.job_id`,
    [profileId, since],
  );
}

/** The best scored jobs found since `since`, sent before or not (resending to a cleaned-up channel), not hidden or expired */
export function bestScored(profileId: string, since: string, minScore: number, trustMin: number, limit: number): MatchView[] {
  return selectViews(
    `m.profile_id = ? AND m.status = 'scored' AND m.user_state NOT IN ('hidden', 'expired') AND j.first_seen_at >= ?
       AND m.score >= ? AND (m.trust IS NULL OR m.trust >= ?)`,
    'ORDER BY m.score DESC, j.first_seen_at DESC LIMIT ?',
    [profileId, since, minScore, trustMin, limit],
  );
}

/** One match; with `withDescription` also the job's full description (the open posting) */
export function getMatch(jobId: string, profileId: string, withDescription = false): MatchView | undefined {
  const row = db.prepare(
    `SELECT m.*, ${JOB_COLS}, j.description, ${COMPANY_COLS}, ${RATING_COLS},
            (SELECT COUNT(*) FROM jobs o WHERE o.company_norm = j.company_norm AND o.duplicate_of IS NULL
               AND o.first_seen_at >= ?) AS company_postings
     FROM matches m
     JOIN jobs j ON j.id = m.job_id
     LEFT JOIN companies c ON c.key = j.company_key LEFT JOIN companies b ON b.key = j.branch_key
     LEFT JOIN company_info ci ON ci.key = j.company_key
     ${RATING_JOIN}
     WHERE m.job_id = ? AND m.profile_id = ?`,
  ).get(companySince(), jobId, profileId) as Record<string, unknown> | undefined;
  if (!row) return undefined;
  const view = toView(row);
  if (withDescription) {
    view.description = (row.description as string | null) ?? null;
    view.contacts = extractContacts(view.description ?? '');
    view.letter = typeof row.letter === 'string' ? (JSON.parse(row.letter) as CoverLetter) : null;
    view.interview = typeof row.interview === 'string' ? (JSON.parse(row.interview) as InterviewPrep) : null;
  }
  return view;
}

/** The next interview without what only its reminders need (StoredInterview) */
function interviewOf(stored: unknown): Interview | null {
  if (typeof stored !== 'string') return null;
  const { at, mode, where, waiting } = JSON.parse(stored) as Interview;
  return { at, zone: TIME_ZONE, mode, where, waiting };
}

function toView(r: Record<string, unknown>): MatchView {
  const parse = (v: unknown): string[] => (typeof v === 'string' ? JSON.parse(v) : []);
  const facts = typeof r.facts === 'string' ? (JSON.parse(r.facts) as JobFacts) : null;
  const roles = parse(r.roles);
  const view: MatchView = {
    ...employerOf({ company: r.company as string | null, facts, title: r.title as string }),
    jobId: r.job_id as string,
    profileId: r.profile_id as string,
    source: r.source as SourceId,
    title: r.title as string,
    company: r.company as string | null,
    // Postings stored before #238 may still have a lone comma for a place
    location: cleanPlace(r.location as string | null),
    url: r.url as string,
    postedAt: r.posted_at as string | null,
    salary: r.salary as string | null,
    contract: r.contract as string | null,
    firstSeenAt: r.first_seen_at as string,
    applyBy: (r.apply_by as string | null) ?? null,
    closedAt: (r.closed_at as string | null) ?? null,
    openCheck: r.open_check ? JSON.parse(r.open_check as string) as OpenCheck : null,
    status: r.status as MatchStatus,
    // Worded now from the rule (a reason stored before rules had kinds keeps its text)
    filterReason: typeof r.filter_kind === 'string'
      ? filterText({ kind: r.filter_kind as FilterKind, value: (r.filter_value as string | null) ?? '' })
      : (r.filter_reason as string | null),
    score: r.score as number | null,
    track: r.track as string | null,
    reasons: parse(r.reasons),
    redFlags: parse(r.red_flags),
    error: r.error as string | null,
    userState: r.user_state as UserState,
    application: typeof r.applied_at === 'string'
      ? {
        at: r.applied_at,
        stage: (r.app_stage as AppStage | null) ?? 'sent',
        notes: (r.app_notes as string | null) ?? '',
        remindedAt: (r.app_reminded_at as string | null) ?? null,
        remindAfter: (r.app_remind_after as string | null) ?? null,
        interview: interviewOf(r.app_interview),
      }
      : null,
    notifiedAt: r.notified_at as string | null,
    via: (r.via as string | null) ?? null,
    trust: r.trust as number | null,
    trustNotes: parse(r.trust_notes),
    anonymous: r.anonymous === 1,
    companyAddress: (r.company_address as string | null) ?? null,
    ...companyLinks(r.company_info),
    companyPostings: Number(r.company_postings ?? 0),
    telegramMessageId: r.telegram_message_id as number | null,
    retryAfter: (r.retry_after as string | null) ?? null,
    roles,
    facts,
    workMode: null,
    country: null,
    language: (r.posting_lang as PostingLanguage | null) ?? null,
    asked: typeof r.asked === 'string' ? (JSON.parse(r.asked) as Asked[]) : [],
    pay: null,
    distanceKm: (r.distance_km as number | null) ?? null,
    distancePrecise: r.distance_precise === 1,
    ...workplaceOf(r),
    workArea: (r.place_name as string | null) ?? null,
    busMinutes: (r.bus_minutes as number | null) ?? null,
    busApprox: typeof r.bus_key === 'string' && r.bus_key.startsWith('area|'),
    busWalk: r.bus_walk === 1,
    partTime: r.part_time === 1,
    excerpt: r.full_text !== 1 && isExcerptText(r.source as string, Number(r.description_len ?? 0)),
    rating: ratingOfRow(r),
    tasteShift: (r.taste_shift as number | null) ?? 0,
    tasteNote: (r.taste_note as string | null) ?? '',
  };
  view.pay = payView({ ...view, facts, roles });
  view.workMode = workModeOf(facts, view.location);
  view.country = countryOf(view.location, view.workMode);
  return view;
}

function companyLinks(json: unknown): Pick<MatchView, 'companyAbout' | 'companySite' | 'companyWiki' | 'companyBraveAt'> {
  const info = typeof json === 'string' ? (JSON.parse(json) as CompanyInfo) : undefined;
  return {
    companyAbout: info?.about ?? null, companySite: info?.site?.url ?? null, companyWiki: info?.wiki?.url ?? null,
    companyBraveAt: info?.braveAt ?? null,
  };
}
