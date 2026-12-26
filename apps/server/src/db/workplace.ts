import { inboxCutoff } from '../../../../shared/rules.ts';
import type { UserState } from '../../../../shared/types.ts';
import type { SourceId } from '../types.ts';
import { now } from './clock.ts';
import { db } from './connection.ts';

// Where the work is, for distances and «Come arrivare»: the address in the posting, the employer on the map, one
// typed by the user, and the bus time from home

export interface WorkplaceRow {
  job_id: string;
  title: string;
  company: string | null;
  location: string | null;
  url: string;
  source: SourceId;
  description: string | null;
  company_key: string | null;
  part_time: number | null;
  work_address: string | null;
  work_lat: number | null;
  work_lon: number | null;
  posting_address: string | null;
  posting_lat: number | null;
  posting_lon: number | null;
  posting_checked_at: string | null;
  company_found: number | null;
  company_address: string | null;
  company_lat: number | null;
  company_lon: number | null;
  company_lookup_v: number | null;
  company_checked_at: string | null;
  /** The address on the employer's website, placed on the map (companies.site_*) */
  company_site_address: string | null;
  company_site_lat: number | null;
  company_site_lon: number | null;
  company_site_checked: string | null;
  /** What the employer's website writes (company_info, JSON): its url, and its addresses (null: not looked for yet) */
  site_url: string | null;
  site_addresses: string | null;
  place_name: string | null;
  place_lat: number | null;
  place_lon: number | null;
  branch_key: string | null;
  branch_found: number | null;
  branch_address: string | null;
  branch_lat: number | null;
  branch_lon: number | null;
  branch_lookup_v: number | null;
  branch_checked_at: string | null;
  distance_km: number | null;
  distance_precise: number;
  bus_minutes: number | null;
  bus_walk: number;
  bus_key: string | null;
  score: number | null;
  full_text: number;
  user_state: UserState;
  first_seen_at: string;
}

const WORKPLACE_SELECT = `
  SELECT m.job_id, j.title, j.company, j.location, j.url, j.source, j.description, j.full_text, j.company_key, j.part_time,
         m.work_address, m.work_lat, m.work_lon, j.posting_address, j.posting_lat, j.posting_lon, j.posting_checked_at,
         c.found AS company_found, c.address AS company_address, c.lat AS company_lat, c.lon AS company_lon,
         c.lookup_v AS company_lookup_v, c.checked_at AS company_checked_at, c.site_address AS company_site_address,
         c.site_lat AS company_site_lat, c.site_lon AS company_site_lon, c.site_checked AS company_site_checked,
         json_extract(ci.info, '$.site.url') AS site_url, json_extract(ci.info, '$.site.addresses') AS site_addresses, m.bus_minutes, m.bus_walk, m.bus_key, m.score,
         j.place_name, j.place_lat, j.place_lon, j.branch_key, b.found AS branch_found, b.address AS branch_address,
         b.lat AS branch_lat, b.lon AS branch_lon, b.lookup_v AS branch_lookup_v, b.checked_at AS branch_checked_at,
         m.distance_km, m.distance_precise, m.user_state, j.first_seen_at
  FROM matches m JOIN jobs j ON j.id = m.job_id LEFT JOIN companies c ON c.key = j.company_key
  LEFT JOIN company_info ci ON ci.key = j.company_key LEFT JOIN companies b ON b.key = j.branch_key`;

export function getWorkplaceRow(jobId: string, profileId: string): WorkplaceRow | undefined {
  return db.prepare(`${WORKPLACE_SELECT} WHERE m.job_id = ? AND m.profile_id = ?`).get(jobId, profileId) as WorkplaceRow | undefined;
}

/**
 * Scored matches worth an itinerary (score from `minScore`), best first. Below that score, only those whose
 * precise distance may be wrong (on the card and in «Più vicini prima»): placed at a company position from a
 * lookup older than `lookupVersion` (it may have guessed one shop of a chain), or with a precise distance that
 * no stored position backs any more (the company, looked up again, has several sites)
 */
export function workplaceCandidates(profileId: string, minScore: number, lookupVersion: number): WorkplaceRow[] {
  return db.prepare(
    `${WORKPLACE_SELECT} WHERE m.profile_id = ? AND m.status = 'scored' AND m.user_state NOT IN ('hidden', 'expired')
       AND (m.score >= ? OR (c.found = 1 AND c.lat IS NOT NULL AND c.lookup_v < ?)
         OR (m.distance_precise = 1 AND m.work_lat IS NULL AND j.posting_lat IS NULL AND b.lat IS NULL AND c.lat IS NULL))
     ORDER BY m.score DESC, j.first_seen_at DESC`,
  ).all(profileId, minScore, lookupVersion) as unknown as WorkplaceRow[];
}

/**
 * The postings of a profile with no AI at all (#225, #230), which nothing scores: those still to see (found in the
 * last INBOX_DAYS) and the saved or applied ones. Nearest first (the distance worked out after the search), then the
 * newest, so the background lookups go where they matter
 */
export function unscoredWorkplaces(profileId: string, at = Date.now()): WorkplaceRow[] {
  return db.prepare(
    `${WORKPLACE_SELECT} WHERE m.profile_id = ? AND m.status = 'pending'
       AND (m.user_state IN ('saved', 'applied') OR (m.user_state = 'new' AND j.first_seen_at >= ?))
     ORDER BY m.distance_km IS NULL, m.distance_km, j.first_seen_at DESC`,
  ).all(profileId, inboxCutoff(at)) as unknown as WorkplaceRow[];
}

/** Scored matches from `minScore` that aren't hidden or expired, as Stato counts how their distances stand (placeReports.ts) */
export function placeRows(profileId: string, minScore: number): WorkplaceRow[] {
  return db.prepare(`${WORKPLACE_SELECT} WHERE m.profile_id = ? AND m.status = 'scored' AND m.user_state NOT IN ('hidden', 'expired') AND m.score >= ?`)
    .all(profileId, minScore) as unknown as WorkplaceRow[];
}

/** The district or village of the area the posting names (null: none), for the workplace and the lists */
export function setJobPlace(jobId: string, place: { name: string; lat: number; lon: number } | null): void {
  db.prepare('UPDATE jobs SET place_name = ?, place_lat = ?, place_lon = ? WHERE id = ?')
    .run(place?.name ?? null, place?.lat ?? null, place?.lon ?? null, jobId);
}

/** The address the AI found in the posting, before the map has placed it: `posting_checked_at` is still unset */
export function keepPostingAddress(jobId: string, address: string): void {
  db.prepare('UPDATE jobs SET posting_address = ? WHERE id = ? AND posting_lat IS NULL').run(address, jobId);
}

/** What came of reading the posting for its address; none never takes away one that another profile's AI found meanwhile */
export function setPostingAddress(jobId: string, address: string | null, coords: { lat: number; lon: number } | null): void {
  db.prepare(`UPDATE jobs SET posting_address = ?, posting_lat = ?, posting_lon = ?, posting_checked_at = ? WHERE id = ?${coords ? '' : ' AND posting_lat IS NULL'}`)
    .run(address, coords?.lat ?? null, coords?.lon ?? null, now(), jobId);
}

export function setManualWorkplace(jobId: string, profileId: string, address: string | null, coords: { lat: number; lon: number } | null): void {
  db.prepare('UPDATE matches SET work_address = ?, work_lat = ?, work_lon = ? WHERE job_id = ? AND profile_id = ?')
    .run(address, coords?.lat ?? null, coords?.lon ?? null, jobId, profileId);
}

/** The card's travel minutes (`walk`: on foot, walking beats the buses) and what they were computed for */
export function setBusMinutes(jobId: string, profileId: string, minutes: number | null, key: string | null, walk = false): void {
  db.prepare('UPDATE matches SET bus_minutes = ?, bus_walk = ?, bus_key = ? WHERE job_id = ? AND profile_id = ?')
    .run(minutes, walk ? 1 : 0, key, jobId, profileId);
}
