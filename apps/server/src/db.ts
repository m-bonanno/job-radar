import { DatabaseSync } from 'node:sqlite';
import { resolve } from 'node:path';
import { config } from './config.ts';
import type { MatchStatus, RawJob, Score, SourceId, UserState } from './types.ts';

export const db = new DatabaseSync(resolve(config.dataDir, 'job-radar.db'));

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS jobs (
    id            TEXT PRIMARY KEY,          -- "<source>:<sourceId>"
    source        TEXT NOT NULL,
    source_id     TEXT NOT NULL,
    title         TEXT NOT NULL,
    company       TEXT,
    location      TEXT,
    description   TEXT,
    url           TEXT NOT NULL,
    posted_at     TEXT,
    salary        TEXT,
    contract      TEXT,
    dedup_key     TEXT NOT NULL,
    duplicate_of  TEXT,
    first_seen_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS jobs_dedup ON jobs (dedup_key);

  CREATE TABLE IF NOT EXISTS matches (
    job_id        TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
    profile_id    TEXT NOT NULL,
    query         TEXT,
    status        TEXT NOT NULL,             -- pending | filtered | scored | error
    filter_reason TEXT,
    score         INTEGER,
    track         TEXT,
    reasons       TEXT,                      -- JSON array
    red_flags     TEXT,                      -- JSON array
    error         TEXT,
    scored_at     TEXT,
    user_state    TEXT NOT NULL DEFAULT 'new',
    notified_at   TEXT,
    created_at    TEXT NOT NULL,
    PRIMARY KEY (job_id, profile_id)
  );
  CREATE INDEX IF NOT EXISTS matches_status ON matches (status);

  CREATE TABLE IF NOT EXISTS source_status (
    source        TEXT PRIMARY KEY,
    last_run_at   TEXT,
    last_ok_at    TEXT,
    last_error    TEXT,
    last_found    INTEGER,
    last_new      INTEGER
  );

  CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  -- Company lookups on OpenStreetMap, cached
  CREATE TABLE IF NOT EXISTS companies (
    key         TEXT PRIMARY KEY,           -- normalized "<company>|<town>"
    found       INTEGER NOT NULL,
    osm_name    TEXT,
    osm_type    TEXT,
    address     TEXT,
    checked_at  TEXT NOT NULL
  );
`);

// Columns added after the first release
function addColumn(table: string, column: string, type: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}
addColumn('matches', 'trust', 'INTEGER');
addColumn('matches', 'trust_notes', 'TEXT');
addColumn('matches', 'retry_after', 'TEXT');
addColumn('jobs', 'company_key', 'TEXT');
addColumn('matches', 'telegram_message_id', 'INTEGER');

const now = () => new Date().toISOString();

/** Lowercase, strip accents and punctuation: used for dedup keys and keyword matching */
export function normalize(text: string | undefined): string {
  return (text ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function dedupKey(job: RawJob): string {
  return `${normalize(job.title)}|${normalize(job.company)}`;
}

// ---- jobs ------------------------------------------------------------------

export interface JobRow {
  id: string;
  source: SourceId;
  source_id: string;
  title: string;
  company: string | null;
  location: string | null;
  description: string | null;
  url: string;
  posted_at: string | null;
  salary: string | null;
  contract: string | null;
  duplicate_of: string | null;
  first_seen_at: string;
}

/** Insert a job if unseen. Returns the stored row and whether it was new. */
export function upsertJob(job: RawJob): { row: JobRow; isNew: boolean } {
  const id = `${job.source}:${job.sourceId}`;
  const existing = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as JobRow | undefined;
  if (existing) return { row: existing, isNew: false };

  const key = dedupKey(job);
  const twin = db
    .prepare('SELECT id FROM jobs WHERE dedup_key = ? AND duplicate_of IS NULL LIMIT 1')
    .get(key) as { id: string } | undefined;

  db.prepare(
    `INSERT INTO jobs (id, source, source_id, title, company, location, description, url,
                       posted_at, salary, contract, dedup_key, duplicate_of, first_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id, job.source, job.sourceId, job.title, job.company ?? null, job.location ?? null,
    job.description ?? null, job.url, job.postedAt ?? null, job.salary ?? null,
    job.contract ?? null, key, twin?.id ?? null, now(),
  );
  return { row: db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as unknown as JobRow, isNew: true };
}

export function setJobDescription(id: string, description: string): void {
  db.prepare('UPDATE jobs SET description = ? WHERE id = ?').run(description, id);
}

// ---- matches ---------------------------------------------------------------

export function createMatch(
  jobId: string,
  profileId: string,
  query: string,
  filterReason: string | null,
): void {
  db.prepare(
    `INSERT OR IGNORE INTO matches (job_id, profile_id, query, status, filter_reason, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(jobId, profileId, query, filterReason ? 'filtered' : 'pending', filterReason, now());
}

export interface PendingMatch {
  job: JobRow;
  profileId: string;
  query: string | null;
}

/** Next match waiting for the LLM: newest postings first */
export function nextPendingMatch(): PendingMatch | undefined {
  const row = db
    .prepare(
      `SELECT m.profile_id, m.query, j.* FROM matches m JOIN jobs j ON j.id = m.job_id
       WHERE m.status = 'pending' AND (m.retry_after IS NULL OR m.retry_after < ?)
       ORDER BY j.first_seen_at DESC LIMIT 1`,
    )
    .get(now()) as (JobRow & { profile_id: string; query: string | null }) | undefined;
  if (!row) return undefined;
  const { profile_id, query, ...job } = row;
  return { job: job as JobRow, profileId: profile_id, query };
}

export function pendingCount(): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM matches WHERE status = 'pending'`).get() as { n: number }).n;
}

export function saveScore(jobId: string, profileId: string, score: Score): void {
  db.prepare(
    `UPDATE matches SET status = 'scored', score = ?, track = ?, reasons = ?, red_flags = ?,
            trust = ?, trust_notes = ?, error = NULL, retry_after = NULL, scored_at = ?
     WHERE job_id = ? AND profile_id = ?`,
  ).run(
    score.score, score.track, JSON.stringify(score.reasons), JSON.stringify(score.redFlags),
    score.trust, JSON.stringify(score.trustNotes), now(), jobId, profileId,
  );
}

/** Keep a match in the queue but skip it until `ms` from now (e.g. the source is rate limiting) */
export function deferMatch(jobId: string, profileId: string, ms: number): void {
  db.prepare('UPDATE matches SET retry_after = ? WHERE job_id = ? AND profile_id = ?')
    .run(new Date(Date.now() + ms).toISOString(), jobId, profileId);
}

// ---- companies -------------------------------------------------------------

export interface CompanyRow {
  key: string;
  found: number;
  osm_name: string | null;
  osm_type: string | null;
  address: string | null;
  checked_at: string;
}

export function setJobCompanyKey(jobId: string, key: string): void {
  db.prepare('UPDATE jobs SET company_key = ? WHERE id = ?').run(key, jobId);
}

export function getCompany(key: string): CompanyRow | undefined {
  return db.prepare('SELECT * FROM companies WHERE key = ?').get(key) as CompanyRow | undefined;
}

export function saveCompany(row: Omit<CompanyRow, 'checked_at'>): void {
  db.prepare(
    `INSERT INTO companies (key, found, osm_name, osm_type, address, checked_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET found = excluded.found, osm_name = excluded.osm_name,
       osm_type = excluded.osm_type, address = excluded.address, checked_at = excluded.checked_at`,
  ).run(row.key, row.found, row.osm_name, row.osm_type, row.address, now());
}

/** Other postings by the same company seen in the last `days` days */
export function companyPostings(company: string, days = 21): { title: string; location: string | null }[] {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  return db.prepare(
    `SELECT title, location FROM jobs WHERE lower(company) = lower(?) AND first_seen_at >= ? AND duplicate_of IS NULL
     ORDER BY first_seen_at DESC LIMIT 30`,
  ).all(company, since) as { title: string; location: string | null }[];
}

export function saveFilter(jobId: string, profileId: string, reason: string): void {
  db.prepare(
    `UPDATE matches SET status = 'filtered', filter_reason = ? WHERE job_id = ? AND profile_id = ?`,
  ).run(reason, jobId, profileId);
}

export function saveError(jobId: string, profileId: string, error: string): void {
  db.prepare(`UPDATE matches SET status = 'error', error = ? WHERE job_id = ? AND profile_id = ?`)
    .run(error, jobId, profileId);
}

export function setUserState(jobId: string, profileId: string, state: UserState): boolean {
  const r = db.prepare('UPDATE matches SET user_state = ? WHERE job_id = ? AND profile_id = ?')
    .run(state, jobId, profileId);
  return Number(r.changes) > 0;
}

export function markNotified(jobId: string, profileId: string, messageId: number): void {
  db.prepare('UPDATE matches SET notified_at = ?, telegram_message_id = ? WHERE job_id = ? AND profile_id = ?')
    .run(now(), messageId, jobId, profileId);
}

/** Put every match of a profile back in the queue (after the profile changed) */
export function resetMatches(profileId: string): number {
  const r = db.prepare(
    `UPDATE matches SET status = 'pending', filter_reason = NULL, error = NULL
     WHERE profile_id = ? AND status IN ('scored', 'filtered', 'error')`,
  ).run(profileId);
  return Number(r.changes);
}

/** Every match of a profile with its job and status (used to re-run the rule filters) */
export function matchesForRefilter(profileId: string): (JobRow & { status: MatchStatus })[] {
  return db.prepare(
    `SELECT j.*, m.status FROM matches m JOIN jobs j ON j.id = m.job_id WHERE m.profile_id = ?`,
  ).all(profileId) as unknown as (JobRow & { status: MatchStatus })[];
}

/** Send a match back to the LLM queue (e.g. a filter no longer rejects it) */
export function requeueMatch(jobId: string, profileId: string): void {
  db.prepare(
    `UPDATE matches SET status = 'pending', filter_reason = NULL, error = NULL WHERE job_id = ? AND profile_id = ?`,
  ).run(jobId, profileId);
}

// Company address (from the OSM cache) and how many postings it published in 21 days
const COMPANY_COLS = `
  (SELECT c.address FROM companies c WHERE c.key = j.company_key) AS company_address,
  (SELECT COUNT(*) FROM jobs o WHERE o.company IS NOT NULL AND lower(o.company) = lower(j.company)
     AND o.duplicate_of IS NULL
     AND o.first_seen_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-21 days')) AS company_postings`;

export interface MatchView {
  jobId: string;
  profileId: string;
  source: SourceId;
  title: string;
  company: string | null;
  location: string | null;
  url: string;
  postedAt: string | null;
  salary: string | null;
  contract: string | null;
  firstSeenAt: string;
  status: MatchStatus;
  filterReason: string | null;
  score: number | null;
  track: string | null;
  reasons: string[];
  redFlags: string[];
  error: string | null;
  userState: UserState;
  notifiedAt: string | null;
  description: string | null;
  trust: number | null;
  trustNotes: string[];
  companyAddress: string | null;
  companyPostings: number;
  telegramMessageId: number | null;
}

export function listMatches(profileId: string, limit = 500): MatchView[] {
  const rows = db.prepare(
    `SELECT m.*, j.source, j.title, j.company, j.location, j.url, j.posted_at, j.salary,
            j.contract, j.first_seen_at, j.description, ${COMPANY_COLS}
     FROM matches m JOIN jobs j ON j.id = m.job_id
     WHERE m.profile_id = ?
     ORDER BY j.first_seen_at DESC LIMIT ?`,
  ).all(profileId, limit) as Record<string, unknown>[];
  return rows.map(toView);
}

export function getMatch(jobId: string, profileId: string): MatchView | undefined {
  const row = db.prepare(
    `SELECT m.*, j.source, j.title, j.company, j.location, j.url, j.posted_at, j.salary,
            j.contract, j.first_seen_at, j.description, ${COMPANY_COLS}
     FROM matches m JOIN jobs j ON j.id = m.job_id WHERE m.job_id = ? AND m.profile_id = ?`,
  ).get(jobId, profileId) as Record<string, unknown> | undefined;
  return row ? toView(row) : undefined;
}

function toView(r: Record<string, unknown>): MatchView {
  const parse = (v: unknown): string[] => (typeof v === 'string' ? JSON.parse(v) : []);
  return {
    jobId: r.job_id as string,
    profileId: r.profile_id as string,
    source: r.source as SourceId,
    title: r.title as string,
    company: r.company as string | null,
    location: r.location as string | null,
    url: r.url as string,
    postedAt: r.posted_at as string | null,
    salary: r.salary as string | null,
    contract: r.contract as string | null,
    firstSeenAt: r.first_seen_at as string,
    status: r.status as MatchStatus,
    filterReason: r.filter_reason as string | null,
    score: r.score as number | null,
    track: r.track as string | null,
    reasons: parse(r.reasons),
    redFlags: parse(r.red_flags),
    error: r.error as string | null,
    userState: r.user_state as UserState,
    notifiedAt: r.notified_at as string | null,
    description: r.description as string | null,
    trust: r.trust as number | null,
    trustNotes: parse(r.trust_notes),
    companyAddress: (r.company_address as string | null) ?? null,
    companyPostings: Number(r.company_postings ?? 0),
    telegramMessageId: r.telegram_message_id as number | null,
  };
}

// ---- source status ---------------------------------------------------------

export function recordSourceRun(source: SourceId, found: number, fresh: number, error?: string): void {
  const t = now();
  db.prepare(
    `INSERT INTO source_status (source, last_run_at, last_ok_at, last_error, last_found, last_new)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (source) DO UPDATE SET
       last_run_at = excluded.last_run_at,
       last_ok_at  = COALESCE(excluded.last_ok_at, source_status.last_ok_at),
       last_error  = excluded.last_error,
       last_found  = excluded.last_found,
       last_new    = excluded.last_new`,
  ).run(source, t, error ? null : t, error ?? null, found, fresh);
}

export function sourceStatuses(): Record<string, unknown>[] {
  return db.prepare('SELECT * FROM source_status').all() as Record<string, unknown>[];
}

// ---- settings --------------------------------------------------------------

export function getSetting(key: string): string | undefined {
  return (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value;
}

export function setSetting(key: string, value: string): void {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
    .run(key, value);
}
