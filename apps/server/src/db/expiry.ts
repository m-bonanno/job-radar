import { inboxCutoff } from '../../../../shared/rules.ts';
import { db } from './connection.ts';

// Whether a posting is still open (expiry.ts): the postings to ask freehire or ClicLavoro Veneto about, what they
// answered, and the matches Job Radar moves to «Scaduti» by itself. Each copy of a posting keeps what its own source
// said; the posting listed for them (the one the matches point to) is read through all of them:
// - closed when a copy says it closed and no copy from a source that is asked is still open (a repost still open
//   keeps it open);
// - its last day to apply: the latest any copy states.

/** The sources asked whether their postings are still open */
export type CheckedSource = 'freehire' | 'cliclavoro';
const CHECKED = "('freehire', 'cliclavoro')";

/**
 * A match the move takes: in «Da vedere» (or older, not looked at) or «Salvati», not discarded by the rules, and
 * never taken out of «Scaduti» by the user (`m`: the table's alias with its dot, or '')
 */
const open = (m: string) => `${m}user_state IN ('new', 'saved') AND ${m}status <> 'filtered' AND ${m}reopened_at IS NULL`;

/** The copies of the listed posting `j`: itself, and the postings that point to it */
const copies = (j: string) => `FROM jobs c WHERE c.id = ${j}.id OR c.duplicate_of = ${j}.id`;
/** The listed posting's last day to apply, read through its copies (SQL, for jobs as `j`) */
export const listedApplyBy = (j = 'j') => `(SELECT MAX(c.apply_by) ${copies(j)})`;
/** When the listed posting closed, read through its copies (SQL, for jobs as `j`): null while one is open */
export const listedClosedAt = (j = 'j') =>
  `(SELECT CASE WHEN COALESCE(SUM(c.source IN ${CHECKED} AND c.closed_at IS NULL), 0) = 0 THEN MAX(c.closed_at) END ${copies(j)})`;

export interface OpenCheck {
  /** The posting ("<source>:<id>") and its id at the source (freehire's slug, ClicLavoro Veneto's RIF) */
  id: string;
  sourceId: string;
}

/**
 * A source's postings to ask about, at most `limit`: ones whose listed posting has a match the move would take, in
 * «Da vedere» or «Salvati», found and last asked before `since` (once a day), not closed. Never asked first.
 */
export function postingsToCheck(source: CheckedSource, since: string, at: number, limit: number): OpenCheck[] {
  return db.prepare(
    `SELECT j.id, j.source_id AS sourceId FROM jobs j JOIN jobs l ON l.id = COALESCE(j.duplicate_of, j.id)
     WHERE j.source = ? AND j.closed_at IS NULL AND j.first_seen_at < ?
       AND (j.open_checked_at IS NULL OR j.open_checked_at < ?)
       AND EXISTS (SELECT 1 FROM matches m WHERE m.job_id = l.id AND ${open('m.')}
                   AND (m.user_state = 'saved' OR l.first_seen_at >= ?))
     ORDER BY j.open_checked_at IS NOT NULL, j.open_checked_at, j.first_seen_at DESC
     LIMIT ?`,
  ).all(source, since, since, inboxCutoff(at), limit) as unknown as OpenCheck[];
}

/** What a source answered about one of its postings (undefined: not stated, or no answer), kept on that copy only */
export function saveOpenCheck(id: string, answer: { closedAt?: string; applyBy?: string }, at: string): void {
  db.prepare('UPDATE jobs SET open_checked_at = ?, closed_at = COALESCE(closed_at, ?), apply_by = COALESCE(?, apply_by) WHERE id = ?')
    .run(at, answer.closedAt ?? null, answer.applyBy ?? null, id);
}

/**
 * Listed postings no longer open by what their copies' sources said (closed, or the last day to apply is before
 * `today`, YYYY-MM-DD), with a match the move would take
 */
export function postingsToExpire(today: string): string[] {
  return (db.prepare(
    `SELECT j.id FROM jobs j
     WHERE j.duplicate_of IS NULL AND EXISTS (SELECT 1 FROM matches m WHERE m.job_id = j.id AND ${open('m.')})
       AND (${listedClosedAt()} IS NOT NULL OR ${listedApplyBy()} < ?)`,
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
