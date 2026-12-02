import { daysAgo } from './clock.ts';
import { db } from './connection.ts';

// The daily clean-up of what is too old to matter

/** Jobs and lookups are kept this long (saved jobs and applications stay) */
const KEEP_DAYS = 90;

/**
 * Forget jobs first seen more than KEEP_DAYS ago (their matches go with them), except
 * the ones saved or applied to; and company and place lookups as old as that.
 */
export function pruneOld(): { jobs: number; companies: number; places: number } {
  const before = daysAgo(KEEP_DAYS);
  const jobs = db.prepare(
    `DELETE FROM jobs WHERE first_seen_at < ? AND NOT EXISTS (
       SELECT 1 FROM matches m WHERE m.job_id = jobs.id AND m.user_state IN ('saved', 'applied'))`,
  ).run(before);
  const companies = db.prepare('DELETE FROM companies WHERE checked_at < ?').run(before);
  const places = db.prepare('DELETE FROM geo_places WHERE checked_at < ?').run(before);
  return { jobs: Number(jobs.changes), companies: Number(companies.changes), places: Number(places.changes) };
}
