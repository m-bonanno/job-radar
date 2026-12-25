import { inboxCutoff } from '../../../../shared/rules.ts';
import { db } from './connection.ts';

// Whether a posting is still open (expiry.ts): the postings to ask freehire, ClicLavoro Veneto or Adzuna about, what
// they answered, and the matches Job Radar moves to «Scaduti» by itself. Each copy of a posting keeps what its own
// source said; the posting listed for them (the one the matches point to, but see `waiting`) is read through all of them:
// - closed when a copy says it closed and no copy from a source that is asked is still open (a repost still open
//   keeps it open);
// - its last day to apply: the latest any copy states;
// - whether its source still lists it (#240): a copy still listed first, else one no longer found.

/** The sources asked whether their postings are still open (Adzuna only whether it still lists them, #240) */
export type CheckedSource = 'freehire' | 'cliclavoro' | 'adzuna';
/** The sources that say when a posting closed: Adzuna never does, so its copies don't keep a posting open */
const CHECKED = "('freehire', 'cliclavoro')";

/**
 * A match the move takes: in «Da vedere» (or older, not looked at) or «Salvati», not discarded by the rules, and
 * never taken out of «Scaduti» by the user (`m`: the table's alias with its dot, or '')
 */
const open = (m: string) => `${m}user_state IN ('new', 'saved') AND ${m}status <> 'filtered' AND ${m}reopened_at IS NULL`;

/** The copies of the posting `j`: the listed one, and the postings that point to it (`j` is one of them) */
const copies = (j: string) =>
  `FROM jobs c WHERE (c.id = COALESCE(${j}.duplicate_of, ${j}.id) OR c.duplicate_of = COALESCE(${j}.duplicate_of, ${j}.id))`;
/**
 * Whether the listed posting's source still lists it, read through its copies (SQL, for jobs as `j`): a JSON
 * OpenCheck from the copy still listed and last confirmed, else the one no longer found; null when none was asked
 */
export const listedOpenCheck = (j = 'j') =>
  `(SELECT json_object('source', c.source, 'listedAt', c.open_listed_at, 'missingSince', c.open_missing_at)
    ${copies(j)} AND (c.open_listed_at IS NOT NULL OR c.open_missing_at IS NOT NULL)
    ORDER BY c.open_missing_at IS NULL DESC, c.open_listed_at DESC LIMIT 1)`;
/** The listed posting's last day to apply, read through its copies (SQL, for jobs as `j`) */
export const listedApplyBy = (j = 'j') => `(SELECT MAX(c.apply_by) ${copies(j)})`;
/** When the listed posting closed, read through its copies (SQL, for jobs as `j`): null while one is open */
export const listedClosedAt = (j = 'j') =>
  `(SELECT CASE WHEN COALESCE(SUM(c.source IN ${CHECKED} AND c.closed_at IS NULL), 0) = 0 THEN MAX(c.closed_at) END ${copies(j)})`;
/** Whether the listed posting is no longer open: closed, or its last day to apply is before the day given (SQL, for jobs as `j`) */
export const listedOver = (j = 'j') => `(${listedClosedAt(j)} IS NOT NULL OR ${listedApplyBy(j)} < ?)`;

export interface PostingToCheck {
  /** The posting ("<source>:<id>") and its id at the source (freehire's slug, ClicLavoro Veneto's RIF, Adzuna's id) */
  id: string;
  sourceId: string;
  /** Its title and company as the source gave them, and a profile with a match on it (a saved one first) */
  title: string;
  company: string | null;
  profileId: string;
}

/**
 * The openings with a match the move would take, by their listed posting, and a profile that has one (a saved one first).
 * The match can be on a copy: next to a posting someone added by hand, the others have the first copy a site gave
 */
const waiting = (which: string) => `(
  SELECT COALESCE(c.duplicate_of, c.id) AS listed,
         COALESCE(MIN(CASE WHEN m.user_state = 'saved' THEN m.profile_id END), MIN(m.profile_id)) AS profileId
  FROM matches m JOIN jobs c ON c.id = m.job_id WHERE ${open('m.')} AND ${which} GROUP BY listed)`;

/**
 * A source's postings to ask about, at most `limit`: ones whose opening has a match the move would take, in «Da vedere»
 * or «Salvati» (only «Salvati» with `savedOnly`), found and last asked before `since` (once a day), not closed. Never
 * asked first.
 */
export function postingsToCheck(source: CheckedSource, since: string, at: number, limit: number, savedOnly = false): PostingToCheck[] {
  const which = savedOnly ? "m.user_state = 'saved'" : "(m.user_state = 'saved' OR c.first_seen_at >= :cutoff)";
  return db.prepare(
    `SELECT j.id, j.source_id AS sourceId, j.title, j.company, w.profileId
     FROM jobs j JOIN ${waiting(which)} w ON w.listed = COALESCE(j.duplicate_of, j.id)
     WHERE j.source = :source AND j.closed_at IS NULL AND j.first_seen_at < :since
       AND (j.open_checked_at IS NULL OR j.open_checked_at < :since)
     ORDER BY j.open_checked_at IS NOT NULL, j.open_checked_at, j.first_seen_at DESC
     LIMIT :limit`,
  ).all({ source, since, limit, ...(savedOnly ? {} : { cutoff: inboxCutoff(at) }) }) as unknown as PostingToCheck[];
}

/** How many of a source's postings are in «Salvati» and could be asked about (Adzuna keeps calls for them, #240) */
export function savedToCheck(source: CheckedSource): number {
  return (db.prepare(
    `SELECT COUNT(*) AS n FROM jobs j JOIN ${waiting("m.user_state = 'saved'")} w ON w.listed = COALESCE(j.duplicate_of, j.id)
     WHERE j.source = ? AND j.closed_at IS NULL`,
  ).get(source) as { n: number }).n;
}

/**
 * What a source answered about one of its postings, kept on that copy only. undefined: not stated, or no answer.
 * `listed`: true when it still lists the posting, false when it no longer finds it (since the first time).
 */
export function saveOpenCheck(id: string, answer: { closedAt?: string; applyBy?: string; listed?: boolean }, at: string): void {
  const listed = answer.listed === undefined ? null : answer.listed ? 1 : 0;
  db.prepare(
    `UPDATE jobs SET open_checked_at = :at, closed_at = COALESCE(closed_at, :closed), apply_by = COALESCE(:applyBy, apply_by),
       open_listed_at = CASE :listed WHEN 1 THEN :at ELSE open_listed_at END,
       open_missing_at = CASE :listed WHEN 1 THEN NULL WHEN 0 THEN COALESCE(open_missing_at, :at) ELSE open_missing_at END
     WHERE id = :id`,
  ).run({ at, closed: answer.closedAt ?? null, applyBy: answer.applyBy ?? null, listed, id });
}

/**
 * Listed postings no longer open by what their copies' sources said (closed, or the last day to apply is before
 * `today`, YYYY-MM-DD), with a match the move would take
 */
export function postingsToExpire(today: string): string[] {
  return (db.prepare(
    `SELECT j.id FROM jobs j
     WHERE EXISTS (SELECT 1 FROM matches m WHERE m.job_id = j.id AND ${open('m.')})
       AND ${listedOver()}`,
  ).all(today) as { id: string }[]).map((r) => r.id);
}

/**
 * Moves a posting's matches still to decide on to «Scaduti» (an application keeps its state, a hidden one stays
 * hidden, one the user put back stays put). Returns the profiles whose match moved.
 */
export function expirePosting(jobId: string): string[] {
  return (db.prepare(`UPDATE matches SET user_state = 'expired' WHERE job_id = ? AND ${open('')} RETURNING profile_id`)
    .all(jobId) as { profile_id: string }[]).map((r) => r.profile_id);
}
