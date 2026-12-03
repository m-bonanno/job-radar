import type { DatabaseSync } from 'node:sqlite';
import { RATING_REASONS } from '../../../../shared/rules.ts';
import type { Match, Rating, RatingReason, TasteSummary } from '../../../../shared/types.ts';
import { normalize } from '../text.ts';
import type { RatedPosting } from '../types.ts';
import { now } from './clock.ts';
import { db } from './connection.ts';

// «Ti piace?»: a profile's ratings of postings, each with what the posting was when rated (title, employer, town,
// roles, pay, distance, the score it had), so a rating outlives the job the daily clean-up removes. A posting hidden
// with «Non mi interessa» has a row too, without stars: a weak low rating. And what the local AI learned from them,
// one taste row per profile (taste.ts writes it, the scorer reads it). Ratings given before a reset don't count.

/** What a rating says: stars (null only for a hidden posting), the chips of «Perché?», a note */
export interface RatingInput {
  stars: number | null;
  reasons: RatingReason[];
  note: string;
}

/** The posting's columns kept with a rating, from the match as the card shows it */
function snapshot(m: Match): (string | number | null)[] {
  const town = (m.location ?? '').split(/[,(]/)[0]!.trim();
  return [m.title, m.employer ?? m.publisher ?? m.company, town || null, JSON.stringify(m.roles), m.pay?.label ?? null, m.distanceKm, m.score];
}

const SNAPSHOT_COLS = 'title, employer, town, roles, pay, distance_km, score';
const SNAPSHOT_SET = 'title = excluded.title, employer = excluded.employer, town = excluded.town, roles = excluded.roles, '
  + 'pay = excluded.pay, distance_km = excluded.distance_km, score = excluded.score';

/** Rate a posting (or say why it was hidden: stars null), with what it is now */
export function saveRating(m: Match, input: RatingInput): void {
  db.prepare(
    `INSERT INTO ratings (profile_id, job_id, stars, hidden, reasons, note, rated_at, ${SNAPSHOT_COLS})
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (profile_id, job_id) DO UPDATE SET stars = excluded.stars, hidden = excluded.hidden, reasons = excluded.reasons,
       note = excluded.note, rated_at = excluded.rated_at, ${SNAPSHOT_SET}`,
  ).run(
    m.profileId, m.jobId, input.stars, m.userState === 'hidden' ? 1 : 0, JSON.stringify(input.reasons), input.note || null, now(),
    ...snapshot(m),
  );
}

/** Take the stars back: a hidden posting keeps its row (it still counts as a weak low rating), else it goes */
export function removeRating(profileId: string, jobId: string): boolean {
  const kept = db.prepare('UPDATE ratings SET stars = NULL, rated_at = ? WHERE profile_id = ? AND job_id = ? AND hidden = 1 AND stars IS NOT NULL')
    .run(now(), profileId, jobId);
  const gone = db.prepare('DELETE FROM ratings WHERE profile_id = ? AND job_id = ? AND hidden = 0').run(profileId, jobId);
  return Number(kept.changes) + Number(gone.changes) > 0;
}

/**
 * The posting was hidden or put back (from the page or a Telegram button): hidden, it counts as a weak low rating
 * (a row without stars, or the stars it has); put back, a row without stars goes. Returns whether a row changed.
 */
export function syncHiddenRating(m: Match): boolean {
  if (m.userState === 'hidden') {
    const r = db.prepare(
      `INSERT INTO ratings (profile_id, job_id, stars, hidden, rated_at, ${SNAPSHOT_COLS}) VALUES (?, ?, NULL, 1, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (profile_id, job_id) DO UPDATE SET hidden = 1, rated_at = excluded.rated_at WHERE hidden = 0`,
    ).run(m.profileId, m.jobId, now(), ...snapshot(m));
    return Number(r.changes) > 0;
  }
  const gone = db.prepare('DELETE FROM ratings WHERE profile_id = ? AND job_id = ? AND hidden = 1 AND stars IS NULL').run(m.profileId, m.jobId);
  const shown = db.prepare('UPDATE ratings SET hidden = 0 WHERE profile_id = ? AND job_id = ? AND hidden = 1').run(m.profileId, m.jobId);
  return Number(gone.changes) + Number(shown.changes) > 0;
}

/** The chip ids stored with a rating, the known ones only */
export function parseReasons(json: unknown): RatingReason[] {
  try {
    const list = typeof json === 'string' ? (JSON.parse(json) as unknown) : [];
    return RATING_REASONS.filter((r) => Array.isArray(list) && list.includes(r));
  } catch {
    return [];
  }
}

/** The rating in a match view's row (matchView.ts joins the ratings table as rt), null when none */
export function ratingOfRow(r: Record<string, unknown>): Rating | null {
  if (typeof r.rating_at !== 'string') return null;
  return {
    stars: (r.rating_stars as number | null) ?? null,
    reasons: parseReasons(r.rating_reasons),
    note: (r.rating_note as string | null) ?? '',
    at: r.rating_at,
  };
}

// ---- what counts for learning ----------------------------------------------------------------------

/** Ratings that count: given after the profile's last reset («Ricomincia da zero») */
const COUNTS = `profile_id = ? AND rated_at > COALESCE((SELECT reset_at FROM taste WHERE profile_id = ?), '')`;

interface RatingRow {
  job_id: string;
  stars: number | null;
  hidden: number;
  reasons: string;
  note: string | null;
  rated_at: string;
  title: string;
  employer: string | null;
  town: string | null;
  roles: string;
  pay: string | null;
  distance_km: number | null;
}

const toPosting = (r: RatingRow): RatedPosting => ({
  title: r.title, employer: r.employer, town: r.town, roles: JSON.parse(r.roles) as string[], pay: r.pay, distanceKm: r.distance_km,
  stars: r.stars, hidden: r.hidden === 1, reasons: parseReasons(r.reasons), note: r.note ?? '',
});

/** The ratings that count, newest first (at most `limit`), and the newest one's time */
export function ratingsForLearning(profileId: string, limit: number): { postings: RatedPosting[]; newest: string | null; total: number } {
  const rows = db.prepare(`SELECT * FROM ratings WHERE ${COUNTS} ORDER BY rated_at DESC LIMIT ?`).all(profileId, profileId, limit) as unknown as RatingRow[];
  return { postings: rows.map(toPosting), newest: rows[0]?.rated_at ?? null, total: ratingCount(profileId) };
}

/** How many ratings count */
export function ratingCount(profileId: string): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM ratings WHERE ${COUNTS}`).get(profileId, profileId) as { n: number }).n;
}

/** How many ratings were given or changed since the summary was written (or since the reset) */
export function newRatingCount(profileId: string): number {
  return (db.prepare(
    `SELECT COUNT(*) AS n FROM ratings WHERE ${COUNTS} AND rated_at > COALESCE((SELECT learned_at FROM taste WHERE profile_id = ?), '')`,
  ).get(profileId, profileId, profileId) as { n: number }).n;
}

// ---- the rated postings most like one being scored ---------------------------------------------------

/** Words of a title too common to tell two jobs apart */
const COMMON = new Set([
  'addetto', 'addetta', 'addetti', 'addette', 'part', 'time', 'full', 'tempo', 'determinato', 'indeterminato', 'pieno', 'parziale',
  'ambosessi', 'anche', 'prima', 'esperienza', 'con', 'per', 'del', 'della', 'dello', 'dei', 'delle', 'nel', 'nella', 'presso',
  'zona', 'sede', 'cercasi', 'cerca', 'cerchiamo', 'ricerca', 'offerta', 'lavoro', 'junior', 'senior', 'urgente', 'stage',
  'tirocinio', 'nuove', 'aperture', 'apertura', 'provincia', 'area', 'figura', 'risorsa', 'persona', 'operatore', 'operatrice',
]);

/**
 * A title's telling words, cut to their first 6 letters so "commesso" and "commessa", "segretario/a" and
 * "segreteria" meet
 */
export function titleStems(title: string): Set<string> {
  return new Set(normalize(title).split(' ').filter((w) => w.length >= 3 && !COMMON.has(w) && !/^\d+$/.test(w)).map((w) => w.slice(0, 6)));
}

/** The posting being scored, as far as it is known before the AI reads it */
export interface Scoring {
  jobId: string;
  title: string;
  employer: string | null;
  town: string | null;
  /** The roles of an earlier score (empty for a new posting) */
  roles: string[];
}

/**
 * How alike a rated posting and the one being scored are: roles in common count twice, words of the title once,
 * the same employer twice; the same town adds a little, but only to something else in common (0: nothing)
 */
export function likeness(a: Pick<RatedPosting, 'title' | 'employer' | 'town' | 'roles'>, b: Omit<Scoring, 'jobId'>): number {
  const roles = a.roles.filter((r) => r !== 'Altro' && b.roles.includes(r)).length;
  const stems = titleStems(b.title);
  const words = [...titleStems(a.title)].filter((w) => stems.has(w)).length;
  const employer = a.employer && b.employer && normalize(a.employer) === normalize(b.employer) ? 1 : 0;
  const base = roles * 2 + words + employer * 2;
  if (base === 0) return 0;
  const town = a.town && b.town && normalize(a.town) === normalize(b.town) ? 0.5 : 0;
  return base + town;
}

/** The rated postings most like this one (never itself), most alike first, then the newest; at most `limit` */
export function similarRatings(profileId: string, posting: Scoring, limit = 5): RatedPosting[] {
  const rows = db.prepare(`SELECT * FROM ratings WHERE ${COUNTS} AND job_id <> ? ORDER BY rated_at DESC LIMIT 400`)
    .all(profileId, profileId, posting.jobId) as unknown as RatingRow[];
  return rows
    .map((r, i) => ({ posting: toPosting(r), alike: likeness(toPosting(r), posting), i }))
    .filter((x) => x.alike > 0)
    .sort((a, b) => b.alike - a.alike || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.posting);
}

// ---- the taste row ------------------------------------------------------------------------------------

export interface TasteRow {
  profile_id: string;
  /** JSON TasteSummary, null when nothing was learned (or after a reset) */
  summary: string | null;
  built_from: number;
  updated_at: string | null;
  edited: number;
  /** The ratings given up to then are in the summary */
  learned_at: string | null;
  /** Ratings given before then don't count */
  reset_at: string | null;
  rescored_at: string | null;
  /** 1: what was learned changed since the scores in the inbox were adapted */
  rescore_due: number;
}

export function tasteRow(profileId: string): TasteRow | undefined {
  return db.prepare('SELECT * FROM taste WHERE profile_id = ?').get(profileId) as TasteRow | undefined;
}

export function tasteSummary(profileId: string): TasteSummary | null {
  const json = tasteRow(profileId)?.summary;
  return json ? (JSON.parse(json) as TasteSummary) : null;
}

const ensureTaste = (profileId: string) => db.prepare('INSERT OR IGNORE INTO taste (profile_id) VALUES (?)').run(profileId);

/**
 * The AI wrote the summary from `builtFrom` ratings, the newest given at `learnedAt`, starting at `startedAt`: a
 * correction or a reset made since wins (nothing saved). Returns whether it was saved.
 */
export function saveLearnedTaste(profileId: string, summary: TasteSummary, builtFrom: number, learnedAt: string, startedAt: string): boolean {
  ensureTaste(profileId);
  const r = db.prepare(
    `UPDATE taste SET summary = ?, built_from = ?, updated_at = ?, learned_at = ?, rescore_due = 1
     WHERE profile_id = ? AND COALESCE(updated_at, '') < ? AND COALESCE(reset_at, '') < ?`,
  ).run(JSON.stringify(summary), builtFrom, now(), learnedAt, profileId, startedAt, startedAt);
  return Number(r.changes) > 0;
}

/** The user corrected the summary: the AI keeps the corrections, and the inbox follows them */
export function saveEditedTaste(profileId: string, summary: TasteSummary | null): void {
  ensureTaste(profileId);
  db.prepare('UPDATE taste SET summary = ?, updated_at = ?, edited = ?, rescore_due = 1 WHERE profile_id = ?')
    .run(summary && JSON.stringify(summary), now(), summary ? 1 : 0, profileId);
}

/** «Ricomincia da zero»: the summary goes, and the ratings given so far no longer count (the stars stay on the cards) */
export function resetTaste(profileId: string): void {
  ensureTaste(profileId);
  const at = now();
  db.prepare(
    `UPDATE taste SET summary = NULL, built_from = 0, updated_at = NULL, edited = 0, learned_at = ?, reset_at = ?, rescore_due = 1
     WHERE profile_id = ?`,
  ).run(at, at, profileId);
}

/** The scores in the inbox were adapted to what was learned */
export function markRescored(profileId: string, at = now()): void {
  ensureTaste(profileId);
  db.prepare('UPDATE taste SET rescored_at = ?, rescore_due = 0 WHERE profile_id = ?').run(at, profileId);
}

/**
 * The postings in «Da vedere» and «Salvati» first seen since `since`, scored again with what was learned: they keep
 * their score until then, and wait behind every new posting (nextPendingMatch). Returns how many.
 */
export function requeueForTaste(profileId: string, since: string): number {
  const r = db.prepare(
    `UPDATE matches SET rescore = 1, attempts = 0, retry_after = NULL, generation = generation + 1
     WHERE profile_id = ? AND status = 'scored' AND user_state IN ('new', 'saved')
       AND job_id IN (SELECT id FROM jobs WHERE first_seen_at >= ?)`,
  ).run(profileId, since);
  return Number(r.changes);
}

/** A profile's ratings and taste out of a database (this one or a copy, which may be older than these tables) */
export function forgetRatings(target: DatabaseSync, profileId: string): void {
  const has = (table: string) => target.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== undefined;
  if (has('ratings')) target.prepare('DELETE FROM ratings WHERE profile_id = ?').run(profileId);
  if (has('taste')) target.prepare('DELETE FROM taste WHERE profile_id = ?').run(profileId);
}
