import { daysAgo } from './clock.ts';
import { db } from './connection.ts';
import { prunePlaceReports } from './placeReports.ts';
import { pruneRatings } from './ratings.ts';
import { pruneCounters } from './settings.ts';
import { pruneSessions } from './users.ts';

// The daily clean-up of what is too old to matter

/** Jobs and lookups are kept this long (saved jobs and applications stay) */
const KEEP_DAYS = 90;

export interface Pruned {
  jobs: number;
  /** Employers on the map (companies) */
  companies: number;
  /** What public pages say about an employer (company_info) */
  about: number;
  /** Job locations on the map (geo_places) */
  places: number;
  /** A town's districts and the towns nearby (area_places) */
  areas: number;
  /** Counters of periods that are over */
  counters: number;
  /** Ratings learning no longer uses, of postings already gone (pruneRatings) */
  ratings: number;
  /** Sign-in sessions that expired */
  sessions: number;
  /** «Posizione sbagliata?» reports looked at long ago */
  placeReports: number;
}

/**
 * Forget jobs first seen more than KEEP_DAYS ago (their matches go with them), except the ones saved or applied
 * to; lookups as old as that (what is said about an employer only when no job left names it); the counters
 * of past months, weeks and days; the ratings of postings gone that learning no longer uses; expired sessions; the
 * «Posizione sbagliata?» reports looked at long ago.
 */
export function pruneOld(now = new Date()): Pruned {
  const before = daysAgo(KEEP_DAYS);
  const jobs = db.prepare(
    `DELETE FROM jobs WHERE first_seen_at < ? AND NOT EXISTS (
       SELECT 1 FROM matches m WHERE m.job_id = jobs.id AND m.user_state IN ('saved', 'applied'))`,
  ).run(before);
  const companies = db.prepare('DELETE FROM companies WHERE checked_at < ?').run(before);
  // After the jobs: an employer whose last posting just went goes too
  const about = db.prepare(
    `DELETE FROM company_info WHERE checked_at < ?
       AND key NOT IN (SELECT company_key FROM jobs WHERE company_key IS NOT NULL)`,
  ).run(before);
  const places = db.prepare('DELETE FROM geo_places WHERE checked_at < ?').run(before);
  const areas = db.prepare('DELETE FROM area_places WHERE checked_at < ?').run(before);
  return {
    jobs: Number(jobs.changes), companies: Number(companies.changes), about: Number(about.changes),
    places: Number(places.changes), areas: Number(areas.changes), counters: pruneCounters(now), ratings: pruneRatings(),
    sessions: pruneSessions(now.toISOString()), placeReports: prunePlaceReports(),
  };
}
