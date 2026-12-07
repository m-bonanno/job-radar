import { COMPANY_WINDOW_DAYS, isExcerptText, SCORE_OK } from '../../../../shared/rules.ts';
import type { CompanyInfo, CompanyRefreshScope } from '../../../../shared/types.ts';
import { normalize } from '../text.ts';
import { now } from './clock.ts';
import { db } from './connection.ts';

// Employers: where OpenStreetMap places them (companies), what public pages say about them (company_info),
// and their other recent postings

export interface CompanyRow {
  key: string;
  found: number;
  osm_name: string | null;
  osm_type: string | null;
  address: string | null;
  lat: number | null;
  lon: number | null;
  checked_at: string;
  lookup_v: number;
  /** The address on its own website, placed on the map (null: none, or not found there) */
  site_address: string | null;
  site_lat: number | null;
  site_lon: number | null;
  /** The website's addresses (JSON) when they were last looked up on the map; null: never */
  site_checked: string | null;
}

export function setJobCompanyKey(jobId: string, key: string | null): void {
  db.prepare('UPDATE jobs SET company_key = ? WHERE id = ?').run(key, jobId);
}

/** The key of the employer's branch near the place the posting names (company.ts findBranch), in companies too */
export function setJobBranchKey(jobId: string, key: string | null): void {
  db.prepare('UPDATE jobs SET branch_key = ? WHERE id = ? AND branch_key IS NOT ?').run(key, jobId, key);
}

export function getCompany(key: string): CompanyRow | undefined {
  return db.prepare('SELECT * FROM companies WHERE key = ?').get(key) as CompanyRow | undefined;
}

export function saveCompany(row: Omit<CompanyRow, 'checked_at' | 'lookup_v' | `site_${string}`>, lookupVersion: number): void {
  db.prepare(
    `INSERT INTO companies (key, found, osm_name, osm_type, address, lat, lon, checked_at, lookup_v) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET found = excluded.found, osm_name = excluded.osm_name,
       osm_type = excluded.osm_type, address = excluded.address, lat = excluded.lat, lon = excluded.lon,
       checked_at = excluded.checked_at, lookup_v = excluded.lookup_v`,
  ).run(row.key, row.found, row.osm_name, row.osm_type, row.address, row.lat, row.lon, now(), lookupVersion);
}

/**
 * The address on the employer's website placed on the map, or none (`coords` null), for the addresses `checked`
 * (JSON, as company_info holds them): the next lookup waits until the website says something else
 */
export function setCompanySite(key: string, checked: string, address: string | null, coords: { lat: number; lon: number } | null): void {
  db.prepare('UPDATE companies SET site_address = ?, site_lat = ?, site_lon = ?, site_checked = ? WHERE key = ?')
    .run(coords ? address : null, coords?.lat ?? null, coords?.lon ?? null, checked, key);
}

/** Other postings by the same company seen in the last `days` days */
export function companyPostings(company: string, days = COMPANY_WINDOW_DAYS): { title: string; location: string | null }[] {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  return db.prepare(
    `SELECT title, location FROM jobs WHERE company_norm = ? AND first_seen_at >= ? AND duplicate_of IS NULL
     ORDER BY first_seen_at DESC LIMIT 30`,
  ).all(normalize(company), since) as { title: string; location: string | null }[];
}

/**
 * Did this publisher leave the employer unnamed in one of its whole postings (not an excerpt) in the last `days`
 * days? The rules judged it so (matches.anonymous): then the part a job site cut off its excerpts can't be where it
 * names them (judge.ts)
 */
export function hidesEmployers(publisher: string, days = COMPANY_WINDOW_DAYS): boolean {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const rows = db.prepare(
    `SELECT j.source, j.full_text, length(trim(coalesce(j.description, ''))) AS len FROM jobs j
     WHERE j.company_norm = ? AND j.first_seen_at >= ? AND j.duplicate_of IS NULL
       AND EXISTS (SELECT 1 FROM matches m WHERE m.job_id = j.id AND m.anonymous = 1)`,
  ).all(normalize(publisher), since) as { source: string; full_text: number; len: number }[];
  return rows.some((r) => r.full_text === 1 || !isExcerptText(r.source, r.len));
}

/**
 * Does this company publish for others? Many recent postings that never name it in their text (a
 * recruiter or job site describing each business: "Caffetteria a Bergamo ricerca…"). Its own
 * postings that name it, even a few, mean it hires itself.
 */
export function publishesForOthers(company: string, days = COMPANY_WINDOW_DAYS): boolean {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const name = normalize(company).split(' ').filter((t) => !['srl', 'srls', 'spa', 'snc', 'sas', 'sa'].includes(t)).join(' ');
  if (name.length < 3) return false;
  const rows = db.prepare(
    `SELECT description FROM jobs WHERE company_norm = ? AND first_seen_at >= ? AND duplicate_of IS NULL LIMIT 60`,
  ).all(normalize(company), since) as { description: string | null }[];
  if (rows.length < 5) return false;
  const naming = rows.filter((r) => ` ${normalize(r.description ?? '')} `.includes(` ${name} `)).length;
  return naming <= rows.length * 0.1;
}

export function getCompanyInfo(key: string): CompanyInfo | undefined {
  const r = db.prepare('SELECT info FROM company_info WHERE key = ?').get(key) as { info: string } | undefined;
  return r ? (JSON.parse(r.info) as CompanyInfo) : undefined;
}

/**
 * Lookups of other employers (other keys) searched on Brave that may be the same company: the same Wikipedia
 * page, or one of these domains in their website's address or in the one they couldn't read. A rough cut by
 * text: the caller checks each one.
 */
export function companyInfosLike(key: string, like: { domains: string[]; wiki?: string }): CompanyInfo[] {
  const terms: string[] = [];
  const args: string[] = [];
  if (like.wiki) {
    terms.push(`json_extract(info, '$.wiki.title') = ?`);
    args.push(like.wiki);
  }
  for (const domain of like.domains) {
    terms.push(`instr(json_extract(info, '$.site.url'), ?) > 0`, `json_extract(info, '$.siteTried.domain') = ?`);
    args.push(domain, domain);
  }
  if (!terms.length) return [];
  const rows = db.prepare(
    `SELECT info FROM company_info WHERE key <> ? AND json_extract(info, '$.braveAt') IS NOT NULL AND (${terms.join(' OR ')})`,
  ).all(key, ...args) as { info: string }[];
  return rows.map((r) => JSON.parse(r.info) as CompanyInfo);
}

const REFRESH_SCOPE: Record<CompanyRefreshScope, string> = {
  saved: `m.user_state IN ('saved', 'applied')`,
  good: `m.status = 'scored' AND m.score >= ${SCORE_OK} AND m.user_state NOT IN ('hidden', 'expired')`,
  all: `m.status = 'scored' AND m.user_state NOT IN ('hidden', 'expired')`,
};

/**
 * Companies of the chosen jobs never searched on Brave, best scored first, each with one of its jobs (the
 * best scored) and that job's profile: what a new lookup needs
 */
export function companiesToRefresh(scope: CompanyRefreshScope): { key: string; jobId: string; profileId: string }[] {
  return db.prepare(
    `SELECT key, job_id AS jobId, profile_id AS profileId FROM (
       SELECT j.company_key AS key, m.job_id, m.profile_id, m.score,
              ROW_NUMBER() OVER (PARTITION BY j.company_key ORDER BY m.score DESC, m.job_id) AS rn
       FROM matches m JOIN jobs j ON j.id = m.job_id LEFT JOIN company_info ci ON ci.key = j.company_key
       WHERE j.company_key IS NOT NULL AND (ci.info IS NULL OR json_extract(ci.info, '$.braveAt') IS NULL)
         AND ${REFRESH_SCOPE[scope]}
     ) WHERE rn = 1 ORDER BY score DESC`,
  ).all() as unknown as { key: string; jobId: string; profileId: string }[];
}

/** Every match whose job is from this company (to refresh their cards) */
export function matchesOfCompany(key: string): { jobId: string; profileId: string }[] {
  return db.prepare(
    `SELECT m.job_id AS jobId, m.profile_id AS profileId FROM matches m JOIN jobs j ON j.id = m.job_id WHERE j.company_key = ?`,
  ).all(key) as unknown as { jobId: string; profileId: string }[];
}

export function saveCompanyInfo(key: string, info: CompanyInfo): void {
  db.prepare(
    `INSERT INTO company_info (key, info, checked_at) VALUES (?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET info = excluded.info, checked_at = excluded.checked_at`,
  ).run(key, JSON.stringify(info), info.checkedAt);
}
