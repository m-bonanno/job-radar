import type { DatabaseSync } from 'node:sqlite';
import { AGREEMENT_MIN, AGREEMENT_WINDOW, RATING_REASONS, scoreLevel, starsLevel } from '../../../../shared/rules.ts';
import type { Agreement, Match, Rating, RatingReason, TasteSummary } from '../../../../shared/types.ts';
import { normalize } from '../text.ts';
import type { RatedPosting } from '../types.ts';
import { fromBlob, similarity } from '../vectors.ts';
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
  /** What the posting says, as numbers (embeddings.ts), and the model that made them */
  vector: Uint8Array | null;
  vector_model: string | null;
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

/**
 * «Quanto il radar ti capisce»: the newest AGREEMENT_WINDOW star ratings against the score each posting had when
 * rated, and the AGREEMENT_WINDOW before them (to see whether learning helps). A posting hidden without stars says
 * too little to count.
 */
export function ratingAgreement(profileId: string): Agreement {
  const rows = db.prepare(
    'SELECT stars, score FROM ratings WHERE profile_id = ? AND stars IS NOT NULL AND score IS NOT NULL ORDER BY rated_at DESC LIMIT ?',
  ).all(profileId, AGREEMENT_WINDOW * 2) as { stars: number; score: number }[];
  const count = (list: typeof rows) => ({ rated: list.length, agree: list.filter((r) => scoreLevel(r.score) === starsLevel(r.stars)).length });
  const before = rows.slice(AGREEMENT_WINDOW);
  return { ...count(rows.slice(0, AGREEMENT_WINDOW)), before: before.length >= AGREEMENT_MIN ? count(before) : null };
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

/** How many of a profile's newest ratings are compared with a posting being scored (and kept once their posting is gone) */
export const RATINGS_KEPT = 400;

/**
 * How alike two postings' numbers must be for a rated one to be an example (embeddings.ts): below it they are about
 * other jobs. Set with npm run eval:examples (eval/examples.ts).
 */
export const MEANING_MIN = 0.5;

/** The posting being scored as numbers, and the model that made them (rated postings by another model don't compare) */
export interface Asking {
  vector: Float32Array;
  model: string;
}

/**
 * The rated postings most like this one (never itself), at most `limit`. With the posting's numbers (`asking`): those
 * whose numbers are close enough (MEANING_MIN), closest first, then the ones still without numbers, compared as
 * below. Without: by roles, title words and employer (likeness), most alike first, then the newest.
 */
export function similarRatings(profileId: string, posting: Scoring, limit = 5, asking: Asking | null = null): RatedPosting[] {
  const rows = db.prepare(`SELECT * FROM ratings WHERE ${COUNTS} AND job_id <> ? ORDER BY rated_at DESC LIMIT ?`)
    .all(profileId, profileId, posting.jobId, RATINGS_KEPT) as unknown as RatingRow[];
  const byWords = (list: RatingRow[]) => list
    .map((r, i) => ({ posting: toPosting(r), alike: likeness(toPosting(r), posting), i }))
    .filter((x) => x.alike > 0)
    .sort((a, b) => b.alike - a.alike || a.i - b.i)
    .map((x) => x.posting);
  if (!asking) return byWords(rows).slice(0, limit);
  const compared = (r: RatingRow) => r.vector !== null && r.vector_model === asking.model;
  const near = rows.filter(compared)
    .map((r) => ({ posting: toPosting(r), alike: similarity(asking.vector, fromBlob(r.vector!)) }))
    .filter((x) => x.alike >= MEANING_MIN)
    .sort((a, b) => b.alike - a.alike)
    .map((x) => x.posting);
  return [...near, ...byWords(rows.filter((r) => !compared(r)))].slice(0, limit);
}

/** What the comparing model reads of a rated posting: its posting's text while the posting is still here */
export interface RatedText {
  jobId: string;
  title: string;
  employer: string | null;
  town: string | null;
  description: string | null;
}

/** Rated postings whose numbers this model hasn't made, among the newest RATINGS_KEPT that count; at most `limit` */
export function ratingsWithoutVector(profileId: string, model: string, limit: number): RatedText[] {
  return db.prepare(
    `SELECT r.job_id AS jobId, r.title, r.employer, r.town, j.description
     FROM (SELECT * FROM ratings WHERE ${COUNTS} ORDER BY rated_at DESC LIMIT ?) r LEFT JOIN jobs j ON j.id = r.job_id
     WHERE r.vector IS NULL OR r.vector_model IS NOT ?
     LIMIT ?`,
  ).all(profileId, profileId, RATINGS_KEPT, model, limit) as unknown as RatedText[];
}

/** A rated posting's numbers, made by `model` */
export function saveRatingVector(profileId: string, jobId: string, model: string, vector: Uint8Array): void {
  db.prepare('UPDATE ratings SET vector = ?, vector_model = ? WHERE profile_id = ? AND job_id = ?').run(vector, model, profileId, jobId);
}

// ---- the taste row ------------------------------------------------------------------------------------

export interface TasteRow {
  profile_id: string;
  /** JSON TasteSummary, null when nothing was learned (or after a reset) */
  summary: string | null;
  /** JSON TasteSummary: the items of `summary` the user wrote, which the AI keeps (null: none) */
  own: string | null;
  built_from: number;
  updated_at: string | null;
  /** The ratings given up to then are in the summary */
  learned_at: string | null;
  /** Ratings given before then don't count */
  reset_at: string | null;
  rescored_at: string | null;
  /** 1: the summary changed since the scores in the inbox were adapted to it */
  rescore_due: number;
}

export function tasteRow(profileId: string): TasteRow | undefined {
  return db.prepare('SELECT * FROM taste WHERE profile_id = ?').get(profileId) as TasteRow | undefined;
}

const parseSummary = (json: string | null | undefined): TasteSummary | null => (json ? (JSON.parse(json) as TasteSummary) : null);

export function tasteSummary(profileId: string): TasteSummary | null {
  return parseSummary(tasteRow(profileId)?.summary);
}

/** The items of the summary the user wrote (null: none) */
export function ownTaste(profileId: string): TasteSummary | null {
  return parseSummary(tasteRow(profileId)?.own);
}

/** Changes whenever the summary is written, corrected or reset (a retaste run stops when it does) */
export function tasteVersion(profileId: string): string {
  const row = tasteRow(profileId);
  return `${row?.updated_at ?? ''}|${row?.reset_at ?? ''}`;
}

/** The profile's taste row, empty when it has none yet (before learning starts: then saving it only updates it) */
export function ensureTaste(profileId: string): void {
  db.prepare('INSERT OR IGNORE INTO taste (profile_id) VALUES (?)').run(profileId);
}

/**
 * The AI wrote the summary from `builtFrom` ratings, the newest given at `learnedAt`, starting at `startedAt`: a
 * correction or a reset made since wins, and a profile deleted meanwhile has no row left (nothing saved: this only
 * updates). The inbox follows only when the summary changed. Returns whether it was saved.
 */
export function saveLearnedTaste(profileId: string, summary: TasteSummary, builtFrom: number, learnedAt: string, startedAt: string): boolean {
  const json = JSON.stringify(summary);
  const r = db.prepare(
    `UPDATE taste SET summary = ?, built_from = ?, updated_at = ?, learned_at = ?,
       rescore_due = CASE WHEN summary IS ? THEN rescore_due ELSE 1 END
     WHERE profile_id = ? AND COALESCE(updated_at, '') < ? AND COALESCE(reset_at, '') < ?`,
  ).run(json, builtFrom, now(), learnedAt, json, profileId, startedAt, startedAt);
  return Number(r.changes) > 0;
}

/**
 * The user corrected the summary (`own`: the items they wrote, which the AI keeps). Returns whether it changed (the
 * inbox then follows it).
 */
export function saveEditedTaste(profileId: string, summary: TasteSummary | null, own: TasteSummary | null): boolean {
  ensureTaste(profileId);
  const json = summary && JSON.stringify(summary);
  const changed = (tasteRow(profileId)?.summary ?? null) !== json;
  db.prepare(`UPDATE taste SET summary = ?, own = ?, updated_at = ?, rescore_due = CASE WHEN ? THEN 1 ELSE rescore_due END
    WHERE profile_id = ?`).run(json, own && JSON.stringify(own), now(), changed ? 1 : 0, profileId);
  return changed;
}

/**
 * «Ricomincia da zero»: the summary and the user's own items go, and the ratings given so far no longer count (the
 * stars stay on the cards). Nothing is left to move a score: the scores lose what the ratings moved at once
 * (clearTasteMoves), no AI needed.
 */
export function resetTaste(profileId: string): void {
  ensureTaste(profileId);
  const at = now();
  db.prepare(
    `UPDATE taste SET summary = NULL, own = NULL, built_from = 0, updated_at = NULL, learned_at = ?, reset_at = ?,
       rescored_at = ?, rescore_due = 0
     WHERE profile_id = ?`,
  ).run(at, at, at, profileId);
}

/** The scores in the inbox were adapted to what was learned */
export function markRescored(profileId: string, at = now()): void {
  db.prepare('UPDATE taste SET rescored_at = ?, rescore_due = 0 WHERE profile_id = ?').run(at, profileId);
}

/** The summary changed while what the ratings teach was off: the inbox follows it when it is on again */
export function markRescoreDue(profileId: string): void {
  db.prepare('UPDATE taste SET rescore_due = 1 WHERE profile_id = ?').run(profileId);
}

// ---- the scores the ratings move ------------------------------------------------------------------------

/** A posting whose score the ratings may move again (taste.ts retaste) */
export interface RetasteRow {
  job_id: string;
  generation: number;
  fit_score: number;
  trust: number;
  roles: string;
  distance_km: number | null;
  distance_precise: number;
}

/**
 * The postings in «Da vedere» and «Salvati» first seen since `since` whose fit is at least `minFit` (below it the
 * ratings are never asked: judge.ts), newest first
 */
export function matchesToRetaste(profileId: string, since: string, minFit: number): RetasteRow[] {
  return db.prepare(
    `SELECT m.job_id, m.generation, m.fit_score, m.trust, m.roles, m.distance_km, m.distance_precise
     FROM matches m JOIN jobs j ON j.id = m.job_id
     WHERE m.profile_id = ? AND m.status = 'scored' AND m.user_state IN ('new', 'saved') AND m.fit_score >= ?
       AND j.first_seen_at >= ?
     ORDER BY j.first_seen_at DESC`,
  ).all(profileId, minFit, since) as unknown as RetasteRow[];
}

/**
 * What the ratings move now, on a posting's fit: written only if it is still the score the scorer saved (a new score
 * meanwhile wins) and something changed. Returns whether it was.
 */
export function saveTasteMove(
  profileId: string, row: Pick<RetasteRow, 'job_id' | 'generation' | 'fit_score'>, move: { score: number; tasteShift: number; tasteNote: string },
): boolean {
  const shift = move.tasteShift || null;
  const note = shift ? move.tasteNote || null : null;
  const r = db.prepare(
    `UPDATE matches SET score = ?, taste_shift = ?, taste_note = ?
     WHERE job_id = ? AND profile_id = ? AND status = 'scored' AND generation = ? AND fit_score = ?
       AND (score IS NOT ? OR taste_shift IS NOT ? OR taste_note IS NOT ?)`,
  ).run(move.score, shift, note, row.job_id, profileId, row.generation, row.fit_score, move.score, shift, note);
  return Number(r.changes) > 0;
}

/** Every score goes back to its fit (a reset, or the ratings switched off). Returns how many changed. */
export function clearTasteMoves(profileId: string): number {
  const r = db.prepare(
    `UPDATE matches SET score = fit_score, taste_shift = NULL, taste_note = NULL
     WHERE profile_id = ? AND taste_shift IS NOT NULL AND fit_score IS NOT NULL`,
  ).run(profileId);
  return Number(r.changes);
}

// ---- how long ratings are kept ---------------------------------------------------------------------

/**
 * A rating stays while its posting is in the database (its card shows the stars). Once the posting is gone
 * (prune.ts), it stays only if learning can still use it: among the profile's newest RATINGS_KEPT, and given after
 * the last reset. Returns how many went.
 */
export function pruneRatings(): number {
  const gone = 'NOT EXISTS (SELECT 1 FROM jobs j WHERE j.id = ratings.job_id)';
  const before = db.prepare(
    `DELETE FROM ratings WHERE ${gone}
       AND rated_at <= COALESCE((SELECT reset_at FROM taste t WHERE t.profile_id = ratings.profile_id), '')`,
  ).run();
  const old = db.prepare(
    `DELETE FROM ratings WHERE ${gone} AND rowid IN (
       SELECT rowid FROM (
         SELECT rowid, ROW_NUMBER() OVER (PARTITION BY profile_id ORDER BY rated_at DESC) AS n FROM ratings
       ) WHERE n > ?)`,
  ).run(RATINGS_KEPT);
  return Number(before.changes) + Number(old.changes);
}

/** A profile's ratings and taste out of a database (this one or a copy, which may be older than these tables) */
export function forgetRatings(target: DatabaseSync, profileId: string): void {
  const has = (table: string) => target.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== undefined;
  if (has('ratings')) target.prepare('DELETE FROM ratings WHERE profile_id = ?').run(profileId);
  if (has('taste')) target.prepare('DELETE FROM taste WHERE profile_id = ?').run(profileId);
}
