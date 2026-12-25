import type { DatabaseSync } from 'node:sqlite';
import { filterText, inboxCutoff } from '../../../../shared/rules.ts';
import type { AppStage, Application, CoverLetter, FilterResult, Interview, InterviewPrep } from '../../../../shared/types.ts';
import { log } from '../log.ts';
import { TIME_ZONE } from '../time.ts';
import type { MatchStatus, Score, SourceId, UserState } from '../types.ts';
import { now } from './clock.ts';
import { db } from './connection.ts';
import { forgetPlaceReports } from './placeReports.ts';
import { forgetRatings } from './ratings.ts';
import { forgetProfileRows } from './profiles.ts';
import type { JobRow } from './jobs.ts';

// A job for a profile (a match): its turn in the AI's queue, the score, the user's state, the application,
// the Telegram alert. How the UI shows one: matchView.ts.

/**
 * A rule filter's verdict as stored: the rule and its value (what the UI words, and the excluded words are
 * counted by), and the text too, which older versions show after a rollback
 */
const filterColumns = (f: FilterResult | null) => [f && filterText(f), f?.kind ?? null, f?.value ?? null];

/** Returns true when the match is new */
export function createMatch(
  jobId: string,
  profileId: string,
  query: string,
  filter: FilterResult | null,
): boolean {
  const r = db.prepare(
    `INSERT OR IGNORE INTO matches (job_id, profile_id, query, status, filter_reason, filter_kind, filter_value, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(jobId, profileId, query, filter ? 'filtered' : 'pending', ...filterColumns(filter), now());
  return Number(r.changes) > 0;
}

/**
 * Matches the scorer gave up on: one more try (the AI may have been fixed meanwhile), only for postings still to see
 * or saved and found in the last INBOX_DAYS days, so one that keeps failing stops coming back once it is old; never
 * for an error the AI would give again (`except`: the AI on the internet's refusal, a paid call each time)
 */
export function requeueErrors(at = Date.now(), except: readonly string[] = []): number {
  const r = db.prepare(
    `UPDATE matches SET status = 'pending', error = NULL, attempts = 0, generation = generation + 1
     WHERE status = 'error' AND user_state IN ('new', 'saved') AND (error IS NULL OR error NOT IN (SELECT value FROM json_each(?)))
       AND job_id IN (SELECT id FROM jobs WHERE first_seen_at >= ?)`,
  ).run(JSON.stringify(except), inboxCutoff(at));
  return Number(r.changes);
}

export interface PendingMatch {
  job: JobRow;
  profileId: string;
  query: string | null;
  /** The scorer's results only apply while the match is still at this generation */
  generation: number;
  /** Failed scoring attempts so far (0 the first time) */
  attempts: number;
}

/** Next match waiting for the LLM: newest postings first */
/** The newest posting waiting for the AI, leaving out the profiles in `skip` (their AI can't answer now) */
export function nextPendingMatch(skip: readonly string[] = []): PendingMatch | undefined {
  const row = db
    .prepare(
      `SELECT m.profile_id, m.query, m.generation, m.attempts AS match_attempts, j.* FROM matches m JOIN jobs j ON j.id = m.job_id
       WHERE m.status = 'pending' AND (m.retry_after IS NULL OR m.retry_after < ?)
         AND m.profile_id NOT IN (SELECT value FROM json_each(?))
       ORDER BY j.first_seen_at DESC LIMIT 1`,
    )
    .get(now(), JSON.stringify(skip)) as (JobRow & { profile_id: string; query: string | null; generation: number; match_attempts: number }) | undefined;
  if (!row) return undefined;
  const { profile_id, query, generation, match_attempts, ...job } = row;
  return { job: job as JobRow, profileId: profile_id, query, generation, attempts: match_attempts };
}

export function pendingCount(): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM matches WHERE status = 'pending'`).get() as { n: number }).n;
}

export interface QueueSnapshot {
  /** Ready to be evaluated now */
  ready: number;
  /** Waiting, but coming back within `soonMs` */
  soon: number;
  /** Waiting, by source (null: the AI failed and will try again), soonest first */
  waiting: { source: SourceId | null; count: number; until: string }[];
}

/** The AI's queue split into what is ready and what waits on purpose (for the progress bar) */
export function queueSnapshot(soonMs: number): QueueSnapshot {
  const at = now();
  const ready = (db.prepare(
    `SELECT COUNT(*) AS n FROM matches WHERE status = 'pending' AND (retry_after IS NULL OR retry_after < ?)`,
  ).get(at) as { n: number }).n;
  const soon = (db.prepare(
    `SELECT COUNT(*) AS n FROM matches WHERE status = 'pending' AND retry_after >= ? AND retry_after <= ?`,
  ).get(at, new Date(Date.now() + soonMs).toISOString()) as { n: number }).n;
  const waiting = (db.prepare(
    `SELECT CASE WHEN m.attempts > 0 THEN NULL ELSE j.source END AS source, COUNT(*) AS count, MIN(m.retry_after) AS until
     FROM matches m JOIN jobs j ON j.id = m.job_id
     WHERE m.status = 'pending' AND m.retry_after >= ?
     GROUP BY 1 ORDER BY until`,
  ).all(at) as unknown as { source: SourceId | null; count: number; until: string }[]);
  return { ready, soon, waiting };
}

// The scorer's writes only apply to a match still pending at the generation it picked up:
// if the profile was saved or a rescore started meanwhile, the stale result is dropped.
// Each returns false when the result was dropped.
const SCORER_WHERE = `WHERE job_id = ? AND profile_id = ? AND status = 'pending' AND generation = ?`;

/** In notify_error from the score until its alert leaves, fails or isn't wanted: closed meanwhile, the app still sends it */
const LEAVING = 'in partenza';

/**
 * A score saved, with its two parts, the fit and what the profile's ratings moved (judge.ts), the prompt version and the
 * model that gave it (unless the profile changed meanwhile)
 */
export function saveScore(m: PendingMatch, score: Score, promptVersion: number, model: string | null = null): boolean {
  const r = db.prepare(
    `UPDATE matches SET status = 'scored', score = ?, track = ?, reasons = ?, red_flags = ?,
            trust = ?, trust_notes = ?, anonymous = ?, roles = ?, error = NULL, retry_after = NULL, attempts = 0, scored_at = ?,
            prompt_v = ?, model = ?, fit_score = ?, taste_shift = ?, taste_note = ?, notify_error = '${LEAVING}'
     ${SCORER_WHERE}`,
  ).run(
    score.score, score.track, JSON.stringify(score.reasons), JSON.stringify(score.redFlags),
    score.trust, JSON.stringify(score.trustNotes), score.anonymous ? 1 : 0, JSON.stringify(score.roles), now(), promptVersion, model,
    score.fit ?? score.score, score.tasteShift || null, score.tasteShift ? score.tasteNote || null : null,
    m.job.id, m.profileId, m.generation,
  );
  return Number(r.changes) > 0;
}

/** Keep a match in the queue but skip it until `ms` from now (e.g. the source is rate limiting) */
export function deferMatch(m: PendingMatch, ms: number): boolean {
  const r = db.prepare(`UPDATE matches SET retry_after = ? ${SCORER_WHERE}`)
    .run(new Date(Date.now() + ms).toISOString(), m.job.id, m.profileId, m.generation);
  return Number(r.changes) > 0;
}

/** The full description revealed an excluded keyword or place */
export function saveScorerFilter(m: PendingMatch, filter: FilterResult): boolean {
  const r = db.prepare(`UPDATE matches SET status = 'filtered', filter_reason = ?, filter_kind = ?, filter_value = ? ${SCORER_WHERE}`)
    .run(...filterColumns(filter), m.job.id, m.profileId, m.generation);
  return Number(r.changes) > 0;
}

/** A failed attempt worth retrying: back in `ms`. Returns the attempts so far (undefined: result dropped). */
export function deferAttempt(m: PendingMatch, ms: number): number | undefined {
  const row = db.prepare(`UPDATE matches SET retry_after = ?, attempts = attempts + 1 ${SCORER_WHERE} RETURNING attempts`)
    .get(new Date(Date.now() + ms).toISOString(), m.job.id, m.profileId, m.generation) as { attempts: number } | undefined;
  return row?.attempts;
}

export function saveError(m: PendingMatch, error: string): boolean {
  const r = db.prepare(`UPDATE matches SET status = 'error', error = ? ${SCORER_WHERE}`)
    .run(error, m.job.id, m.profileId, m.generation);
  return Number(r.changes) > 0;
}

export function setDistance(jobId: string, profileId: string, km: number | null, precise: boolean): void {
  db.prepare('UPDATE matches SET distance_km = ?, distance_precise = ? WHERE job_id = ? AND profile_id = ?')
    .run(km, precise ? 1 : 0, jobId, profileId);
}

/** Every match of a profile, for its distance (workplace.ts recomputeDistances) */
export function matchesForDistance(profileId: string): { job_id: string; title: string; location: string | null }[] {
  return db.prepare(
    `SELECT m.job_id, j.title, j.location FROM matches m JOIN jobs j ON j.id = m.job_id WHERE m.profile_id = ?`,
  ).all(profileId) as never;
}

/** A rule filter rejects the job after a profile change (a score in flight for it is dropped) */
export function saveFilter(jobId: string, profileId: string, filter: FilterResult): void {
  db.prepare(
    `UPDATE matches SET status = 'filtered', filter_reason = ?, filter_kind = ?, filter_value = ?, generation = generation + 1
     WHERE job_id = ? AND profile_id = ?`,
  ).run(...filterColumns(filter), jobId, profileId);
}

export function setUserState(jobId: string, profileId: string, state: UserState): boolean {
  // Marked as applied: the application starts today (unless it was already dated). Taken out of «Scaduti» (put
  // back, saved, added again by hand): the user says it is open, so Job Radar no longer moves it there (expiry.ts)
  const at = now();
  const r = db.prepare(
    `UPDATE matches SET user_state = ?,
       applied_at = CASE WHEN ? = 'applied' THEN COALESCE(applied_at, ?) ELSE applied_at END,
       app_stage = CASE WHEN ? = 'applied' THEN COALESCE(app_stage, 'sent') ELSE app_stage END,
       reopened_at = CASE WHEN user_state = 'expired' AND ? <> 'expired' THEN ? ELSE reopened_at END
     WHERE job_id = ? AND profile_id = ?`,
  ).run(state, state, at, state, state, at, jobId, profileId);
  return Number(r.changes) > 0;
}

/** Update an application's date, stage and notes */
export function setApplication(jobId: string, profileId: string, app: Pick<Application, 'at' | 'stage' | 'notes'>): boolean {
  const r = db.prepare(
    `UPDATE matches SET applied_at = ?, app_stage = ?, app_notes = ?
     WHERE job_id = ? AND profile_id = ? AND user_state = 'applied'`,
  ).run(app.at, app.stage, app.notes || null, jobId, profileId);
  return Number(r.changes) > 0;
}

/**
 * An application waiting for an answer (waitingSince, shared/rules.ts): sent, or after its interview, whose first
 * reminder counts as given (waitAfterInterview): only `app_remind_after` brings one
 */
export const WAITING = `user_state = 'applied' AND (app_stage = 'sent' OR (app_stage = 'interview' AND json_extract(app_interview, '$.waiting')))`;

/** Applications sent before `before` still waiting for an answer: never reminded, or put off until now */
export function followUpsDue(profileId: string, before: string): string[] {
  return (db.prepare(
    `SELECT job_id FROM matches
     WHERE profile_id = ? AND ${WAITING}
       AND ((app_reminded_at IS NULL AND applied_at < ?) OR (app_remind_after IS NOT NULL AND app_remind_after < ?))
     ORDER BY applied_at LIMIT 5`,
  ).all(profileId, before, now()) as { job_id: string }[]).map((r) => r.job_id);
}

/** Reminded now. A day still to come stays: it was put off again («Ricordamelo tra 4 giorni») as the message arrived */
export function markReminded(jobId: string, profileId: string): void {
  const at = now();
  db.prepare(
    `UPDATE matches SET app_reminded_at = ?, app_remind_after = CASE WHEN app_remind_after > ? THEN app_remind_after END
     WHERE job_id = ? AND profile_id = ?`,
  ).run(at, at, jobId, profileId);
}

/**
 * A follow-up put off («Ho sollecitato», «Ricordamelo tra 4 giorni», on Telegram too): no nudge for `days` days, and
 * Telegram's first reminder counts as given, so it comes only then too. False: no application waiting for an answer.
 */
export function putOffFollowUp(jobId: string, profileId: string, days: number): boolean {
  const at = new Date();
  const r = db.prepare(
    `UPDATE matches SET app_reminded_at = COALESCE(app_reminded_at, ?), app_remind_after = ?
     WHERE job_id = ? AND profile_id = ? AND ${WAITING}`,
  ).run(at.toISOString(), new Date(at.getTime() + days * 86_400_000).toISOString(), jobId, profileId);
  return Number(r.changes) > 0;
}

/** Where an application stands, from a Telegram button */
export function setAppStage(jobId: string, profileId: string, stage: AppStage): boolean {
  const r = db.prepare(`UPDATE matches SET app_stage = ?, app_remind_after = NULL WHERE job_id = ? AND profile_id = ? AND user_state = 'applied'`)
    .run(stage, jobId, profileId);
  return Number(r.changes) > 0;
}

// ---- the next interview (#377) ----

/** What an interview's reminders say: the evening before, two hours before, how it went */
export type InterviewNews = 'eve' | 'soon' | 'after';

/** The next interview as kept (`app_interview`): what the page shows, and what its reminders need */
export interface StoredInterview extends Interview {
  /** When this day and time were written: a reminder due before then has nothing to say */
  setAt: string;
  /** The last reminder given */
  told: InterviewNews | null;
  /** Its own address on the map, once looked up (interviewPoint): kept here, it goes with the address and the profile */
  point?: { lat: number; lon: number };
}

const interviewFrom = (json: string): StoredInterview => ({ ...JSON.parse(json) as Omit<StoredInterview, 'zone'>, zone: TIME_ZONE });

export function storedInterview(jobId: string, profileId: string): StoredInterview | null {
  const row = db.prepare('SELECT app_interview FROM matches WHERE job_id = ? AND profile_id = ?').get(jobId, profileId) as
    { app_interview: string | null } | undefined;
  return row?.app_interview ? interviewFrom(row.app_interview) : null;
}

/** What a person writes of an interview */
export type InterviewInput = Pick<Interview, 'at' | 'mode' | 'where'>;

/**
 * The interview of a saved posting or an application (null: none any more), which is then an application with an
 * interview fixed. The same day and time, held the same way, keep the reminders already given, else they start again; a
 * new day ends the wait for an answer. False: the posting isn't there, or it is neither saved nor applied to.
 */
export function setNextInterview(jobId: string, profileId: string, next: InterviewInput | null, notes: string, at = now()): boolean {
  const old = storedInterview(jobId, profileId);
  const same = next !== null && old?.at === next.at;
  const stored: Omit<StoredInterview, 'zone'> | null = next && {
    ...next,
    waiting: same && old.waiting,
    ...(same && old.mode === next.mode ? { setAt: old.setAt, told: old.told } : { setAt: at, told: null }),
    ...(old?.where === next.where && { point: old.point }),
  };
  const r = db.prepare(
    `UPDATE matches SET app_interview = ?, app_stage = 'interview', user_state = 'applied', applied_at = COALESCE(applied_at, ?),
       app_notes = ?, app_remind_after = CASE WHEN ? THEN app_remind_after END
     WHERE job_id = ? AND profile_id = ? AND user_state IN ('saved', 'applied')`,
  ).run(stored && JSON.stringify(stored), at, notes || null, Number(same), jobId, profileId);
  return Number(r.changes) > 0;
}

/** The interviews a reminder may be due for: fixed, dated, and not answered about yet */
export function interviewsToTell(profileId: string): { jobId: string; interview: StoredInterview }[] {
  return (db.prepare(
    `SELECT job_id, app_interview FROM matches
     WHERE profile_id = ? AND user_state = 'applied' AND app_stage = 'interview' AND app_interview IS NOT NULL
       AND NOT json_extract(app_interview, '$.waiting') AND json_extract(app_interview, '$.told') IS NOT 'after'`,
  ).all(profileId) as { job_id: string; app_interview: string }[])
    .map((r) => ({ jobId: r.job_id, interview: interviewFrom(r.app_interview) }));
}

/** A reminder was given, for the interview at that moment (its day may have changed while the message left) */
export function markInterviewTold(jobId: string, profileId: string, at: string, news: InterviewNews): void {
  db.prepare(
    `UPDATE matches SET app_interview = json_set(app_interview, '$.told', ?)
     WHERE job_id = ? AND profile_id = ? AND json_extract(app_interview, '$.at') = ?`,
  ).run(news, jobId, profileId, at);
}

/** Where the interview at `where` is on the map */
export function setInterviewPoint(jobId: string, profileId: string, where: string, point: { lat: number; lon: number }): void {
  db.prepare(
    `UPDATE matches SET app_interview = json_set(app_interview, '$.point', json(?))
     WHERE job_id = ? AND profile_id = ? AND json_extract(app_interview, '$.where') = ?`,
  ).run(JSON.stringify(point), jobId, profileId, where);
}

/**
 * «Aspetto risposta» after an interview: a nudge to follow it up in `days` days. False: no interview fixed, or its day
 * is still to come (a button of an old question, once there is a new date)
 */
export function waitAfterInterview(jobId: string, profileId: string, days: number): boolean {
  const r = db.prepare(
    `UPDATE matches SET app_interview = json_set(app_interview, '$.waiting', json('true'))
     WHERE job_id = ? AND profile_id = ? AND user_state = 'applied' AND app_stage = 'interview' AND json_extract(app_interview, '$.at') < ?`,
  ).run(jobId, profileId, now());
  return Number(r.changes) > 0 && putOffFollowUp(jobId, profileId, days);
}

/** Sent to Telegram: in its own message with buttons, or in a daily summary (buttons false) */
export function markNotified(jobId: string, profileId: string, messageId: number, buttons = false): void {
  db.prepare(
    `UPDATE matches SET notified_at = ?, telegram_message_id = ?, telegram_buttons = ?, notify_error = NULL, notify_deferred = 0
     WHERE job_id = ? AND profile_id = ?`,
  ).run(now(), messageId, buttons ? 1 : 0, jobId, profileId);
}

/** Good enough for an alert but over the hourly cap: counted in the next "N more" message instead */
export function markNotifyDeferred(jobId: string, profileId: string): void {
  db.prepare('UPDATE matches SET notify_deferred = 1, notify_error = NULL WHERE job_id = ? AND profile_id = ?').run(jobId, profileId);
}

/** Profiles with alerts over the cap that no "N more" message has counted yet */
export function profilesWithDeferredAlerts(): string[] {
  return (db.prepare('SELECT DISTINCT profile_id FROM matches WHERE notify_deferred = 1').all() as { profile_id: string }[])
    .map((r) => r.profile_id);
}

/** Alerts put off by the cap and still worth a mention: not sent since, not saved, hidden or applied to */
export function deferredAlerts(profileId: string): string[] {
  return (db.prepare(
    `SELECT job_id FROM matches WHERE profile_id = ? AND notify_deferred = 1 AND notified_at IS NULL AND user_state = 'new'`,
  ).all(profileId) as { job_id: string }[]).map((r) => r.job_id);
}

/** These deferred alerts were counted in a message (or aren't wanted any more); the ones no longer worth a mention go too */
export function clearDeferredAlerts(profileId: string, jobIds: string[]): void {
  db.prepare(
    `UPDATE matches SET notify_deferred = 0 WHERE profile_id = ? AND notify_deferred = 1
       AND (job_id IN (SELECT value FROM json_each(?)) OR notified_at IS NOT NULL OR user_state <> 'new')`,
  ).run(profileId, JSON.stringify(jobIds));
}

/** The row number of a match (what Telegram buttons carry) */
export function matchRow(jobId: string, profileId: string): number | undefined {
  const r = db.prepare('SELECT rowid AS n FROM matches WHERE job_id = ? AND profile_id = ?').get(jobId, profileId) as { n: number } | undefined;
  return r?.n;
}

/** The match a Telegram button points to */
export function matchAtRow(row: number): { jobId: string; profileId: string } | undefined {
  const r = db.prepare('SELECT job_id, profile_id FROM matches WHERE rowid = ?').get(row) as { job_id: string; profile_id: string } | undefined;
  return r && { jobId: r.job_id, profileId: r.profile_id };
}

/** The Telegram message holding this job's own buttons, if any */
export function buttonsMessage(jobId: string, profileId: string): number | undefined {
  const r = db.prepare(
    'SELECT telegram_message_id AS id FROM matches WHERE job_id = ? AND profile_id = ? AND telegram_buttons = 1',
  ).get(jobId, profileId) as { id: number | null } | undefined;
  return r?.id ?? undefined;
}

/** An automatic alert could not be sent: remember it so it is retried */
export function markNotifyFailed(jobId: string, profileId: string, error: string): void {
  db.prepare('UPDATE matches SET notify_error = ? WHERE job_id = ? AND profile_id = ?').run(error, jobId, profileId);
}

/** Alerts that failed, or that a closed app or a full disk held back, and haven't been sent since, oldest first */
export function failedAlerts(profileId: string): string[] {
  return (db.prepare(
    `SELECT m.job_id FROM matches m JOIN jobs j ON j.id = m.job_id
     WHERE m.profile_id = ? AND m.notify_error IS NOT NULL AND m.notified_at IS NULL
     ORDER BY j.first_seen_at LIMIT 20`,
  ).all(profileId) as { job_id: string }[]).map((r) => r.job_id);
}

/** The latest alert that could not be sent, for the status page */
export function lastNotifyError(): { error: string; jobId: string } | undefined {
  const r = db.prepare(
    `SELECT notify_error AS error, job_id FROM matches WHERE notify_error <> '${LEAVING}' AND notified_at IS NULL
     ORDER BY created_at DESC LIMIT 1`,
  ).get() as { error: string; job_id: string } | undefined;
  return r && { error: r.error, jobId: r.job_id };
}

export function clearNotifyError(jobId: string, profileId: string): void {
  db.prepare('UPDATE matches SET notify_error = NULL WHERE job_id = ? AND profile_id = ?').run(jobId, profileId);
}

/**
 * Put a profile's matches back in the queue after it changed («Rivaluta»): the postings still to see (found within
 * INBOX_DAYS) and the saved ones, not the whole history, which would keep the AI busy for hours (#169). Matches
 * already pending are re-queued too, so a score being computed with the old profile is dropped.
 */
export function resetMatches(profileId: string, at = Date.now()): number {
  const r = db.prepare(
    `UPDATE matches SET status = 'pending', filter_reason = NULL, filter_kind = NULL, filter_value = NULL, error = NULL, attempts = 0,
            generation = generation + 1
     WHERE profile_id = ? AND status IN ('pending', 'scored', 'filtered', 'error')
       AND (user_state = 'saved' OR (user_state = 'new' AND job_id IN (SELECT id FROM jobs WHERE first_seen_at >= ?)))`,
  ).run(profileId, inboxCutoff(at));
  return Number(r.changes);
}

/**
 * Remove what a profile left in a database (this one or a copy): its matches, i.e. scores, the AI's reasons
 * citing the CV, applications, notes and letters, its ratings and what the AI learned from them, its «Posizione
 * sbagliata?» reports, and its settings. The jobs stay for the other profiles.
 */
export function forgetProfile(target: DatabaseSync, profileId: string): void {
  target.prepare('DELETE FROM matches WHERE profile_id = ?').run(profileId);
  forgetRatings(target, profileId);
  forgetPlaceReports(target, profileId);
  forgetProfileRows(target, profileId);
  // Every key that ends with its id: its marks (profileKey) and what its AI spent (aiSpend.ts)
  target.prepare("DELETE FROM settings WHERE key LIKE '%:' || ?").run(profileId);
  // The searches of the last runs have its words and towns in them (pipeline.ts): the next run starts over
  target.prepare("DELETE FROM settings WHERE key LIKE 'poll:sent:%'").run();
}

/**
 * Forget a deleted profile, then rewrite the database file: deleted rows stay in its free pages until
 * overwritten, and in the WAL until a checkpoint
 */
export function deleteProfileData(profileId: string): void {
  forgetProfile(db, profileId);
  try {
    db.exec('VACUUM');
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  } catch (err) {
    log('[db] vacuum after deleting a profile:', err instanceof Error ? err.message : err);
  }
}

/** Every match of a profile with its job and status (used to re-run the rule filters) */
export function matchesForRefilter(profileId: string): (JobRow & { status: MatchStatus; query: string | null; user_state: UserState })[] {
  return db.prepare(
    `SELECT j.*, m.status, m.query, m.user_state FROM matches m JOIN jobs j ON j.id = m.job_id WHERE m.profile_id = ?`,
  ).all(profileId) as unknown as (JobRow & { status: MatchStatus; query: string | null; user_state: UserState })[];
}

/**
 * A profile's scored matches the rules about unnamed employers may judge differently now (requeueUnnamed), with
 * their job: the ones those rules judged (`anonymous`), and the others with trust `trustMin` or more by a publisher
 * of `postings` or more postings since `since` (CV harvesting, judge.ts)
 */
export function unnamedRuleMatches(
  profileId: string, postings: number, since: string, trustMin: number,
): (JobRow & { anonymous: number; trust: number | null })[] {
  return db.prepare(
    `SELECT j.*, m.anonymous, m.trust FROM matches m JOIN jobs j ON j.id = m.job_id
     WHERE m.profile_id = ? AND m.status = 'scored' AND (m.anonymous = 1 OR (m.trust >= ? AND j.company_norm IN (
       SELECT company_norm FROM jobs WHERE company_norm IS NOT NULL AND duplicate_of IS NULL AND first_seen_at >= ?
       GROUP BY company_norm HAVING COUNT(*) >= ?)))`,
  ).all(profileId, trustMin, since, postings) as unknown as (JobRow & { anonymous: number; trust: number | null })[];
}

/** A profile's scored matches held down for a licence or a qualification it lacks (RULE_NOTES.missing in judge.ts), with their job */
export function missingRuleMatches(profileId: string): JobRow[] {
  return db.prepare(
    `SELECT j.* FROM matches m JOIN jobs j ON j.id = m.job_id
     WHERE m.profile_id = ? AND m.status = 'scored' AND m.red_flags LIKE '%in «Cosa hai», non c''è.%'`,
  ).all(profileId) as unknown as JobRow[];
}

/** What a match added by hand is queued for: the rule filters don't apply to a job the user chose */
export const CHOSEN_BY_USER = 'aggiunto a mano';

/** A job the user added by hand that a source had found and the filters discarded: score it anyway */
export function chooseMatch(jobId: string, profileId: string): void {
  db.prepare('UPDATE matches SET query = ? WHERE job_id = ? AND profile_id = ?').run(CHOSEN_BY_USER, jobId, profileId);
  requeueMatch(jobId, profileId);
}

/** Send a match back to the LLM queue (e.g. a filter no longer rejects it) */
export function requeueMatch(jobId: string, profileId: string): void {
  db.prepare(
    `UPDATE matches SET status = 'pending', filter_reason = NULL, filter_kind = NULL, filter_value = NULL, error = NULL, attempts = 0,
            generation = generation + 1
     WHERE job_id = ? AND profile_id = ?`,
  ).run(jobId, profileId);
}

/** «Preparati al colloquio» (#268): the questions the profile's AI wrote for this job */
export function saveInterview(jobId: string, profileId: string, prep: InterviewPrep): void {
  db.prepare('UPDATE matches SET interview = ? WHERE job_id = ? AND profile_id = ?').run(JSON.stringify(prep), jobId, profileId);
}

export function saveLetter(jobId: string, profileId: string, letter: CoverLetter): void {
  db.prepare('UPDATE matches SET letter = ? WHERE job_id = ? AND profile_id = ?').run(JSON.stringify(letter), jobId, profileId);
}
