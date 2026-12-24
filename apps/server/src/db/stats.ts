import type { Recap, SourceId } from '../../../../shared/types.ts';
import { db } from './connection.ts';
import { WAITING } from './matches.ts';

// Counts of what happened, for the health checks, «Stato» and the weekly summary

/** Jobs first seen since `since` (every source) */
export function jobsSince(since: string): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM jobs WHERE first_seen_at >= ?').get(since) as { n: number }).n;
}

/** Jobs sent on Telegram to a profile since `since` */
export function alertsSentSince(profileId: string, since: string): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM matches WHERE profile_id = ? AND notified_at >= ?').get(profileId, since) as { n: number }).n;
}

export interface WeekStats {
  /** Postings found for the profile since `since` */
  seen: number;
  /** …of which good enough for an alert (score ≥ minScore, not suspicious) */
  good: number;
  /** Saved and not applied to yet (all) */
  saved: number;
  /** Applications sent since `since` */
  applied: number;
  /** Applications waiting for an answer (all) */
  waiting: number;
  /** Interviews or offers (all) */
  interviews: number;
}

/** What happened since `since` (ISO), all profiles together, for «Stato» */
export function recap(since: string, minScore: number, trustMin: number): Recap {
  const one = (sql: string, ...params: (string | number)[]) => (db.prepare(sql).get(...params) as { n: number }).n;
  return {
    found: one(`SELECT COUNT(*) AS n FROM jobs WHERE first_seen_at >= ? AND duplicate_of IS NULL`, since),
    filtered: one(`SELECT COUNT(*) AS n FROM matches WHERE status = 'filtered' AND created_at >= ?`, since),
    // Both found in the period, like «Annunci nuovi» (not re-evaluated in it: a rescore would count old postings
    // again, and the evaluated could outnumber the new)
    evaluated: one(`SELECT COUNT(*) AS n FROM matches m JOIN jobs j ON j.id = m.job_id WHERE j.first_seen_at >= ?
                    AND m.status = 'scored'`, since),
    good: one(`SELECT COUNT(*) AS n FROM matches m JOIN jobs j ON j.id = m.job_id WHERE j.first_seen_at >= ?
               AND m.status = 'scored' AND m.score >= ? AND (m.trust IS NULL OR m.trust >= ?)`, since, minScore, trustMin),
    sent: one(`SELECT COUNT(*) AS n FROM matches WHERE notified_at >= ?`, since),
  };
}

/**
 * Postings first seen since `since` that fit (scored from `minScore`, not suspicious) for at least one profile, by
 * the source that brought them (a posting found again by another source counts for the first), for «Stato»
 */
export function fitsBySource(since: string, minScore: number, trustMin: number): Partial<Record<SourceId, number>> {
  const rows = db.prepare(
    `SELECT j.source AS source, COUNT(DISTINCT j.id) AS n FROM matches m JOIN jobs j ON j.id = m.job_id
     WHERE j.first_seen_at >= ? AND m.status = 'scored' AND m.score >= ? AND (m.trust IS NULL OR m.trust >= ?)
     GROUP BY j.source`,
  ).all(since, minScore, trustMin) as { source: SourceId; n: number }[];
  return Object.fromEntries(rows.map((r) => [r.source, r.n]));
}

export function weekStats(profileId: string, since: string, minScore: number, trustMin: number): WeekStats {
  const one = (sql: string, ...params: (string | number)[]) => (db.prepare(sql).get(profileId, ...params) as { n: number }).n;
  return {
    seen: one(`SELECT COUNT(*) AS n FROM matches m JOIN jobs j ON j.id = m.job_id WHERE m.profile_id = ? AND j.first_seen_at >= ?`, since),
    good: one(`SELECT COUNT(*) AS n FROM matches m JOIN jobs j ON j.id = m.job_id WHERE m.profile_id = ? AND j.first_seen_at >= ?
               AND m.status = 'scored' AND m.score >= ? AND (m.trust IS NULL OR m.trust >= ?)`, since, minScore, trustMin),
    saved: one(`SELECT COUNT(*) AS n FROM matches WHERE profile_id = ? AND user_state = 'saved'`),
    applied: one(`SELECT COUNT(*) AS n FROM matches WHERE profile_id = ? AND user_state = 'applied' AND applied_at >= ?`, since),
    waiting: one(`SELECT COUNT(*) AS n FROM matches WHERE profile_id = ? AND ${WAITING}`),
    interviews: one(`SELECT COUNT(*) AS n FROM matches WHERE profile_id = ? AND user_state = 'applied' AND app_stage IN ('interview', 'offer')`),
  };
}
