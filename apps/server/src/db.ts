import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue, type SQLOutputValue } from 'node:sqlite';
import { normalize } from './text.ts';
import { log } from './log.ts';
import { resolve } from 'node:path';
import { config, VERSION } from './config.ts';
import {
  COMPANY_WINDOW_DAYS, employerOf, inboxCutoff, isExcerptText, isPartTime, isStaffingAgency, placeName, ROLE_RENAMES, SCORE_OK,
  searchText,
} from '../../../shared/rules.ts';
import { payView } from '../../../shared/pay.ts';
import type {
  AppStage, Application, ArchiveBucket, ArchivePage, CompanyInfo, CompanyRefreshScope, CoverLetter, JobFacts, ListSort, Match, Recap,
} from '../../../shared/types.ts';
import { extractContacts } from '../../../shared/contacts.ts';
import type { MatchStatus, RawJob, Score, SourceId, UserState } from './types.ts';

const DB_PATH = resolve(config.dataDir, 'job-radar.db');
const existed = existsSync(DB_PATH);
// Waits up to 5 s for a lock (e.g. a timetable import running next to the app) instead of failing
export const db = new DatabaseSync(DB_PATH, { timeout: 5000 });

// ---- backups -----------------------------------------------------------------
// A consistent copy (VACUUM INTO, so the WAL is included) in data/backups: one a day, kept for a
// week, and one before the first start of a new version or a schema change, kept for the last three.

const BACKUP_DIR = resolve(config.dataDir, 'backups');
const KEEP_DAILY = 7;
const KEEP_UPGRADE = 3;
const DAILY = /^job-radar-\d{4}-\d{2}-\d{2}\.db$/;
// "job-radar-v0.26.1-before-v0.27.0.db", "job-radar-before-schema-5.db", the older "job-radar-before-v0.20.0.db"
const UPGRADE = /^job-radar-.*before-.+\.db$/;

/**
 * Keep the newest `keep` copies whose names match: by time, as names don't sort by version ("v0.9.0" after
 * "v0.10.0"). The copy just made is always the newest (the old file is removed before VACUUM INTO).
 */
function prune(pattern: RegExp, keep: number): void {
  const files = readdirSync(BACKUP_DIR).filter((f) => pattern.test(f))
    .map((f) => ({ f, t: statSync(resolve(BACKUP_DIR, f)).mtimeMs }))
    .sort((a, b) => a.t - b.t || a.f.localeCompare(b.f, undefined, { numeric: true }));
  for (const { f } of files.slice(0, -keep)) rmSync(resolve(BACKUP_DIR, f), { force: true });
}

/** Copy the database to data/backups/<name>; returns the path */
export function backupDb(name: string): string {
  mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
  const path = resolve(BACKUP_DIR, name);
  rmSync(path, { force: true });
  db.exec(`VACUUM INTO '${path.replace(/'/g, "''")}'`);
  chmodSync(path, 0o600);
  prune(DAILY, KEEP_DAILY);
  prune(UPGRADE, KEEP_UPGRADE);
  return path;
}

/** Today's backup, once a day (from the daily maintenance); a failure is kept for the status page */
export function dailyBackup(day: string): string | undefined {
  const name = `job-radar-${day}.db`;
  if (existsSync(resolve(BACKUP_DIR, name))) return undefined;
  try {
    const path = backupDb(name);
    setSetting('backup:lastError', '');
    return path;
  } catch (err) {
    setSetting('backup:lastError', err instanceof Error ? err.message : String(err));
    throw err;
  }
}

/** The newest copy in data/backups (daily or before an upgrade), how many there are, the last daily failure */
export function backupInfo(): { lastAt: string | null; count: number; error: string | null } {
  let times: number[] = [];
  try {
    times = readdirSync(BACKUP_DIR).filter((f) => DAILY.test(f) || UPGRADE.test(f))
      .map((f) => statSync(resolve(BACKUP_DIR, f)).mtimeMs);
  } catch {
    // no copies yet
  }
  return {
    lastAt: times.length ? new Date(Math.max(...times)).toISOString() : null,
    count: times.length,
    error: getSetting('backup:lastError') || null,
  };
}

/** A version that names a release ("0.27.0"; not "dev" builds or the "latest" image) */
const isRelease = (v: string | undefined): v is string => v !== undefined && /^\d/.test(v);
const safeName = (v: string) => v.replace(/[^\w.+-]+/g, '_');

/** The copy before an upgrade: a failure is logged, it never stops the start */
function upgradeCopy(name: string): boolean {
  try {
    backupDb(name);
    return true;
  } catch (err) {
    console.error('[backup] before upgrade:', err instanceof Error ? err.message : err);
    return false;
  }
}

// First start of a new version: copy the database before its migrations run, named after both versions
// ("job-radar-v0.26.1-before-v0.27.0.db": the database as 0.26.1 left it)
let upgradeCopied = false;
{
  let last: string | undefined;
  try {
    last = (db.prepare(`SELECT value FROM settings WHERE key = 'appVersion'`).get() as { value: string } | undefined)?.value;
  } catch {
    // no settings table yet: a new database
  }
  if (existed && last !== VERSION) {
    const from = isRelease(last) ? `v${safeName(last)}-` : '';
    const to = isRelease(VERSION) ? `v${safeName(VERSION)}` : safeName(VERSION);
    upgradeCopied = upgradeCopy(`job-radar-${from}before-${to}.db`);
  }
}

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

  -- Job locations ("Rho (MI)") geocoded on OpenStreetMap, cached
  -- Districts and nearby towns of a profile's town (OpenStreetMap), JSON AreaPlaces, cached
  CREATE TABLE IF NOT EXISTS area_places (
    key         TEXT PRIMARY KEY,           -- normalized town | radius km
    data        TEXT NOT NULL,
    checked_at  TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS geo_places (
    key         TEXT PRIMARY KEY,           -- normalized location
    found       INTEGER NOT NULL,
    lat         REAL,
    lon         REAL,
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
// Bumped whenever a match is (re)queued: a score computed for an older generation is dropped
addColumn('matches', 'generation', 'INTEGER NOT NULL DEFAULT 0');
// Last failed Telegram alert: the alert is retried later instead of being lost
addColumn('matches', 'notify_error', 'TEXT');
// Failed scoring attempts in a row (LLM down, timeouts): marked 'error' after a few
addColumn('matches', 'attempts', 'INTEGER NOT NULL DEFAULT 0');
// Full-description fetches (LinkedIn): when last tried and how many failed in a row
addColumn('jobs', 'details_tried_at', 'TEXT');
addColumn('jobs', 'details_failures', 'INTEGER NOT NULL DEFAULT 0');
// normalize(company): counts postings per company through an index
addColumn('jobs', 'company_norm', 'TEXT');
// Roles the posting hires for (JSON array, from the LLM)
addColumn('matches', 'roles', 'TEXT');
// Straight-line distance from the profile's home; precise = measured to the company's address
addColumn('matches', 'distance_km', 'REAL');
addColumn('matches', 'distance_precise', 'INTEGER NOT NULL DEFAULT 0');
// Company position from OpenStreetMap
addColumn('companies', 'lat', 'REAL');
addColumn('companies', 'lon', 'REAL');
// Details read off the posting by the LLM (JSON JobFacts) and when it was tried (set on failure too)
addColumn('jobs', 'facts', 'TEXT');
addColumn('jobs', 'facts_at', 'TEXT');
// Version of the prompt the facts were read with (older ones are read again while idle)
addColumn('jobs', 'facts_v', 'INTEGER NOT NULL DEFAULT 1');
// How the company was looked up: 2 = also by name alone around the job's town (older misses are retried)
addColumn('companies', 'lookup_v', 'INTEGER NOT NULL DEFAULT 1');
// Workplace address written in the posting (read by the LLM, checked word for word), and when it was looked for
addColumn('jobs', 'posting_address', 'TEXT');
addColumn('jobs', 'posting_lat', 'REAL');
addColumn('jobs', 'posting_lon', 'REAL');
addColumn('jobs', 'posting_checked_at', 'TEXT');
// Part-time job (contract, title or description say so): 1/0, null = not computed yet
addColumn('jobs', 'part_time', 'INTEGER');
// Workplace address typed by the user for this job, with its position
addColumn('matches', 'work_address', 'TEXT');
addColumn('matches', 'work_lat', 'REAL');
addColumn('matches', 'work_lon', 'REAL');
// Door-to-door minutes by bus with the profile's default hours, and what it was computed for
addColumn('matches', 'bus_minutes', 'INTEGER');
addColumn('matches', 'bus_key', 'TEXT');
// Cover letter written for this job (JSON CoverLetter)
addColumn('matches', 'letter', 'TEXT');
// What public pages say about a company (JSON CompanyInfo), by the same key as companies
db.exec(`CREATE TABLE IF NOT EXISTS company_info (
  key        TEXT PRIMARY KEY,
  info       TEXT NOT NULL,
  checked_at TEXT NOT NULL
)`);
// 1 when the job's Telegram message has its own buttons (not a daily summary or an old message)
addColumn('matches', 'telegram_buttons', 'INTEGER NOT NULL DEFAULT 0');
// Application follow-up: when it was sent, where it stands, the user's notes, the reminder sent
addColumn('matches', 'applied_at', 'TEXT');
addColumn('matches', 'app_stage', 'TEXT');
addColumn('matches', 'app_notes', 'TEXT');
addColumn('matches', 'app_reminded_at', 'TEXT');
// Applications marked before this existed: dated when the job was found, no reminder for them
db.exec(`UPDATE matches SET applied_at = created_at, app_stage = 'sent', app_reminded_at = created_at
         WHERE user_state = 'applied' AND applied_at IS NULL`);

// Role labels were feminine before they became "/a" forms: convert the stored ones (idempotent, cheap)
{
  const old = Object.keys(ROLE_RENAMES);
  const rows = db.prepare(`SELECT job_id, profile_id, roles FROM matches WHERE roles IS NOT NULL`).all() as {
    job_id: string; profile_id: string; roles: string;
  }[];
  const update = db.prepare('UPDATE matches SET roles = ? WHERE job_id = ? AND profile_id = ?');
  for (const r of rows) {
    const roles = JSON.parse(r.roles) as string[];
    if (!roles.some((x) => old.includes(x))) continue;
    update.run(JSON.stringify(roles.map((x) => ROLE_RENAMES[x] ?? x)), r.job_id, r.profile_id);
  }
}

// ---- numbered migrations -------------------------------------------------------------------
// Everything above is the schema as it was before numbered migrations (idempotent, version 1). From
// version 2 each change is a numbered step that runs once, in order, inside a transaction; the
// database is copied before the first start of a new version (see the backups above). A released
// step is never edited: a new one is added.

const MIGRATIONS: { version: number; name: string; up: () => void }[] = [
  {
    version: 2,
    name: 'health, prompt version, reminder snooze',
    up: () => {
      // Source runs in a row that found nothing (a source that changed its format fails silently)
      addColumn('source_status', 'zero_runs', 'INTEGER NOT NULL DEFAULT 0');
      // Version of the scoring prompt a match was scored with
      addColumn('matches', 'prompt_v', 'INTEGER');
      // "Ricordamelo più avanti" on a follow-up reminder: the next one goes out after this
      addColumn('matches', 'app_remind_after', 'TEXT');
    },
  },
  {
    version: 3,
    name: 'full text of postings read from their page',
    up: () => {
      // 1 when the description is the posting's full text read from its own page (not the source's excerpt)
      addColumn('jobs', 'full_text', 'INTEGER NOT NULL DEFAULT 0');
    },
  },
  {
    version: 4,
    name: 'freehire links say they come from the app',
    up: () => {
      // freehire's redirects count clicks by origin: the app's links are `src=api`, not freehire's own `web`
      db.exec(`UPDATE jobs SET url = replace(url, 'src=web', 'src=api')
               WHERE source = 'freehire' AND url LIKE 'https://freehire.me/api/v1/go/%src=web%'`);
    },
  },
  {
    version: 5,
    name: 'alerts over the hourly cap kept until summarized',
    up: () => {
      // 1 = good enough for an alert but over the hourly cap: counted in the next "N more" message
      addColumn('matches', 'notify_deferred', 'INTEGER NOT NULL DEFAULT 0');
    },
  },
];

export const SCHEMA_VERSION = MIGRATIONS.at(-1)?.version ?? 1;

export function schemaVersion(): number {
  return (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
}

function migrate(): void {
  if (schemaVersion() < 1) db.exec('PRAGMA user_version = 1');
  for (const m of MIGRATIONS) {
    if (m.version <= schemaVersion()) continue;
    // The schema changes under the same version name (a development build): copied first all the same
    if (existed && !upgradeCopied) upgradeCopied = upgradeCopy(`job-radar-before-schema-${SCHEMA_VERSION}.db`);
    db.exec('BEGIN');
    try {
      m.up();
      db.exec(`PRAGMA user_version = ${m.version}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw new Error(`Database migration ${m.version} (${m.name}) failed: ${err instanceof Error ? err.message : err}`);
    }
  }
}
migrate();
db.prepare(`INSERT INTO settings (key, value) VALUES ('appVersion', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`).run(VERSION);

const now = () => new Date().toISOString();
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

const DEDUP_DAYS = 30;
/** Characters a duplicate's whole text must add to its twin's excerpt to replace it (not just formatting) */
const TWIN_TEXT_GAIN = 200;
const KEEP_DAYS = 90;

export { normalize };

// One-time backfill of company_norm, then the indexes the list query needs
{
  const missing = db.prepare('SELECT id, company FROM jobs WHERE company_norm IS NULL AND company IS NOT NULL').all() as {
    id: string; company: string;
  }[];
  const set = db.prepare('UPDATE jobs SET company_norm = ? WHERE id = ?');
  for (const r of missing) set.run(normalize(r.company), r.id);
  db.exec(`
    CREATE INDEX IF NOT EXISTS jobs_company ON jobs (company_norm, first_seen_at);
    CREATE INDEX IF NOT EXISTS jobs_first_seen ON jobs (first_seen_at);
    CREATE INDEX IF NOT EXISTS matches_profile ON matches (profile_id);
  `);
}

// One-time backfill of part_time
{
  const missing = db.prepare('SELECT id, title, contract, description FROM jobs WHERE part_time IS NULL').all() as {
    id: string; title: string; contract: string | null; description: string | null;
  }[];
  const set = db.prepare('UPDATE jobs SET part_time = ? WHERE id = ?');
  for (const r of missing) set.run(isPartTime(r) ? 1 : 0, r.id);
}

/**
 * Same title, company and town = the same opening. Without a company nothing is merged (two "Commesso/a"
 * postings by unnamed shops are different jobs); the town keeps a chain's branches apart.
 */
export function dedupKey(job: RawJob): string {
  if (!job.company?.trim()) return `${job.source}:${job.sourceId}`;
  const town = normalize((job.location ?? '').split(/[,(·]/)[0] ?? '');
  return `${normalize(job.title)}|${normalize(job.company)}|${town}`;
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
  details_tried_at: string | null;
  details_failures: number;
  facts: string | null;
  facts_at: string | null;
  facts_v: number;
  full_text?: number;
  /** The employer's lookups key ("name|town"), set by the company check; null without a named employer */
  company_key?: string | null;
}

/**
 * Insert a job if unseen. Returns the stored row and whether it was new. A job stored with only an
 * excerpt gets the whole text when the source now sends it (read again by the AI once, like a page read).
 * `twinUpdated`: the job is a duplicate whose whole text replaced its twin's excerpt (the twin is scored again).
 */
export function upsertJob(job: RawJob): { row: JobRow; isNew: boolean; twinUpdated?: boolean } {
  const id = `${job.source}:${job.sourceId}`;
  // A link from a source is kept only as a web address (never javascript:, data: or file:)
  if (!/^https?:\/\//i.test(job.url)) job = { ...job, url: '' };
  const existing = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as JobRow | undefined;
  if (existing) {
    if (!job.fullText || existing.full_text === 1) return { row: existing, isNew: false };
    const text = job.description?.trim() ?? '';
    const stored = (existing.description ?? '').trim().length;
    if (isExcerptText(existing.source, stored) && text.length > stored) {
      const profiles = setFullText(id, text);
      log(`[jobs] ${id}: whole text from ${job.source} (${text.length} characters), scored again for ${profiles.length} profile(s)`);
    } else {
      // Short enough to have been whole already (only the formatting differs): nothing to judge again
      db.prepare('UPDATE jobs SET full_text = 1 WHERE id = ?').run(id);
    }
    return { row: getJob(id)!, isNew: false };
  }

  // Same title and company seen recently (on another source, or reposted): a duplicate.
  // Older twins don't count: a job reposted months later is a new opening.
  const key = dedupKey(job);
  const twin = db
    .prepare(`SELECT id, full_text, length(trim(coalesce(description, ''))) AS len FROM jobs
              WHERE dedup_key = ? AND duplicate_of IS NULL AND first_seen_at >= ? LIMIT 1`)
    .get(key, daysAgo(DEDUP_DAYS)) as { id: string; full_text: number; len: number } | undefined;
  // The duplicate brings the whole text (a source that gives it, or a posting pasted by hand) and the twin
  // has only an excerpt (Jooble's snippet of the same Indeed or Subito posting): the twin, the one listed
  // and scored, takes the text and is judged again
  const text = job.description?.trim() ?? '';
  const twinUpdated = Boolean(twin && (job.fullText || job.source === 'manual') && twin.full_text !== 1
    && text.length >= Number(twin.len) + TWIN_TEXT_GAIN);
  if (twin && twinUpdated) {
    const profiles = setFullText(twin.id, text);
    log(`[jobs] ${twin.id}: whole text from its twin ${id} (${text.length} characters), scored again for ${profiles.length} profile(s)`);
  }

  db.prepare(
    `INSERT INTO jobs (id, source, source_id, title, company, company_norm, location, description, url,
                       posted_at, salary, contract, dedup_key, duplicate_of, first_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id, job.source, job.sourceId, job.title, job.company ?? null, job.company ? normalize(job.company) : null,
    job.location ?? null, job.description ?? null, job.url, job.postedAt ?? null, job.salary ?? null,
    job.contract ?? null, key, twin?.id ?? null, now(),
  );
  db.prepare('UPDATE jobs SET part_time = ?, full_text = ? WHERE id = ?')
    .run(isPartTime({ ...job, contract: job.contract ?? null, description: job.description ?? null }) ? 1 : 0, job.fullText ? 1 : 0, id);
  return { row: db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as unknown as JobRow, isNew: true, twinUpdated };
}

export function getJob(id: string): JobRow | undefined {
  return db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as JobRow | undefined;
}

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

/** Store the details read off a posting; null = extraction failed (not tried again) */
export function saveFacts(id: string, facts: JobFacts | null, version: number): void {
  db.prepare('UPDATE jobs SET facts = ?, facts_at = ?, facts_v = ? WHERE id = ?')
    .run(facts ? JSON.stringify(facts) : null, now(), version, id);
}

/** Newest scored job whose details were never read (backfill while the scorer is idle) */
/** A job whose details were never read, or read with an older prompt (scored jobs, newest first) */
export function nextJobWithoutFacts(version: number): JobRow | undefined {
  return db.prepare(
    `SELECT * FROM jobs j WHERE (j.facts_at IS NULL OR j.facts_v < ?)
       AND EXISTS (SELECT 1 FROM matches m WHERE m.job_id = j.id AND m.status = 'scored')
     ORDER BY j.facts_at IS NOT NULL, j.first_seen_at DESC LIMIT 1`,
  ).get(version) as JobRow | undefined;
}

export function setJobDescription(id: string, description: string): void {
  db.prepare('UPDATE jobs SET description = ? WHERE id = ?').run(description, id);
  const job = getJob(id);
  if (job) db.prepare('UPDATE jobs SET part_time = ? WHERE id = ?').run(isPartTime(job) ? 1 : 0, id);
}

/**
 * The posting's full text, read from its own page when the source gave only an excerpt: it replaces the
 * excerpt, the details are read again and every profile's match goes back to the AI once
 */
export function setFullText(id: string, text: string): string[] {
  db.prepare('UPDATE jobs SET description = ?, full_text = 1, facts = NULL, facts_at = NULL WHERE id = ?').run(text, id);
  const job = getJob(id);
  if (job) db.prepare('UPDATE jobs SET part_time = ? WHERE id = ?').run(isPartTime(job) ? 1 : 0, id);
  const profiles = (db.prepare(`SELECT profile_id FROM matches WHERE job_id = ? AND status IN ('scored', 'pending')`).all(id) as { profile_id: string }[])
    .map((r) => r.profile_id);
  for (const p of profiles) requeueMatch(id, p);
  return profiles;
}

/** Remember a full-description fetch; returns the failures in a row so far */
export function recordDetailsAttempt(id: string, ok: boolean): number {
  db.prepare(
    `UPDATE jobs SET details_tried_at = ?, details_failures = ${ok ? '0' : 'details_failures + 1'} WHERE id = ?`,
  ).run(now(), id);
  return ok ? 0 : (db.prepare('SELECT details_failures AS n FROM jobs WHERE id = ?').get(id) as { n: number }).n;
}

// ---- matches ---------------------------------------------------------------

/** Returns true when the match is new */
export function createMatch(
  jobId: string,
  profileId: string,
  query: string,
  filterReason: string | null,
): boolean {
  const r = db.prepare(
    `INSERT OR IGNORE INTO matches (job_id, profile_id, query, status, filter_reason, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(jobId, profileId, query, filterReason ? 'filtered' : 'pending', filterReason, now());
  return Number(r.changes) > 0;
}

/** Matches the LLM gave up on: one more try (once a day, the LLM may have been fixed) */
export function requeueErrors(): number {
  const r = db.prepare(
    `UPDATE matches SET status = 'pending', error = NULL, attempts = 0, generation = generation + 1 WHERE status = 'error'`,
  ).run();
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
export function nextPendingMatch(): PendingMatch | undefined {
  const row = db
    .prepare(
      `SELECT m.profile_id, m.query, m.generation, m.attempts AS match_attempts, j.* FROM matches m JOIN jobs j ON j.id = m.job_id
       WHERE m.status = 'pending' AND (m.retry_after IS NULL OR m.retry_after < ?)
       ORDER BY j.first_seen_at DESC LIMIT 1`,
    )
    .get(now()) as (JobRow & { profile_id: string; query: string | null; generation: number; match_attempts: number }) | undefined;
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

export function saveScore(m: PendingMatch, score: Score, promptVersion: number): boolean {
  const r = db.prepare(
    `UPDATE matches SET status = 'scored', score = ?, track = ?, reasons = ?, red_flags = ?,
            trust = ?, trust_notes = ?, roles = ?, error = NULL, retry_after = NULL, attempts = 0, scored_at = ?, prompt_v = ?
     ${SCORER_WHERE}`,
  ).run(
    score.score, score.track, JSON.stringify(score.reasons), JSON.stringify(score.redFlags),
    score.trust, JSON.stringify(score.trustNotes), JSON.stringify(score.roles), now(), promptVersion, m.job.id, m.profileId,
    m.generation,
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
export function saveScorerFilter(m: PendingMatch, reason: string): boolean {
  const r = db.prepare(`UPDATE matches SET status = 'filtered', filter_reason = ? ${SCORER_WHERE}`)
    .run(reason, m.job.id, m.profileId, m.generation);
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

// ---- companies -------------------------------------------------------------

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
}

export function setJobCompanyKey(jobId: string, key: string | null): void {
  db.prepare('UPDATE jobs SET company_key = ? WHERE id = ?').run(key, jobId);
}

export function getCompany(key: string): CompanyRow | undefined {
  return db.prepare('SELECT * FROM companies WHERE key = ?').get(key) as CompanyRow | undefined;
}

export function saveCompany(row: Omit<CompanyRow, 'checked_at' | 'lookup_v'>, lookupVersion: number): void {
  db.prepare(
    `INSERT INTO companies (key, found, osm_name, osm_type, address, lat, lon, checked_at, lookup_v) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET found = excluded.found, osm_name = excluded.osm_name,
       osm_type = excluded.osm_type, address = excluded.address, lat = excluded.lat, lon = excluded.lon,
       checked_at = excluded.checked_at, lookup_v = excluded.lookup_v`,
  ).run(row.key, row.found, row.osm_name, row.osm_type, row.address, row.lat, row.lon, now(), lookupVersion);
}

// ---- places and distances --------------------------------------------------

export interface PlaceRow {
  key: string;
  found: number;
  lat: number | null;
  lon: number | null;
  checked_at: string;
}

export function getPlace(key: string): PlaceRow | undefined {
  return db.prepare('SELECT * FROM geo_places WHERE key = ?').get(key) as PlaceRow | undefined;
}

export function savePlace(key: string, coords: { lat: number; lon: number } | null): void {
  db.prepare(
    `INSERT INTO geo_places (key, found, lat, lon, checked_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET found = excluded.found, lat = excluded.lat, lon = excluded.lon,
       checked_at = excluded.checked_at`,
  ).run(key, coords ? 1 : 0, coords?.lat ?? null, coords?.lon ?? null, now());
}

export function getAreaPlaces(key: string): { data: string; checked_at: string } | undefined {
  return db.prepare('SELECT data, checked_at FROM area_places WHERE key = ?').get(key) as
    { data: string; checked_at: string } | undefined;
}

export function saveAreaPlaces(key: string, data: unknown): void {
  db.prepare(
    `INSERT INTO area_places (key, data, checked_at) VALUES (?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET data = excluded.data, checked_at = excluded.checked_at`,
  ).run(key, JSON.stringify(data), now());
}

export function setDistance(jobId: string, profileId: string, km: number | null, precise: boolean): void {
  db.prepare('UPDATE matches SET distance_km = ?, distance_precise = ? WHERE job_id = ? AND profile_id = ?')
    .run(km, precise ? 1 : 0, jobId, profileId);
}

/** Every match of a profile with what its distance is measured to: the workplace when known, else the job's location */
export function matchesForDistance(profileId: string): {
  job_id: string; title: string; location: string | null; company_lat: number | null; company_lon: number | null;
}[] {
  return db.prepare(
    `SELECT m.job_id, j.title, j.location,
            -- the best known workplace: typed by the user, the company on the map, the posting
            COALESCE(m.work_lat, c.lat, j.posting_lat) AS company_lat,
            COALESCE(m.work_lon, c.lon, j.posting_lon) AS company_lon
     FROM matches m JOIN jobs j ON j.id = m.job_id
     LEFT JOIN companies c ON c.key = j.company_key AND c.found = 1
     WHERE m.profile_id = ?`,
  ).all(profileId) as never;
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

/** A rule filter rejects the job after a profile change (a score in flight for it is dropped) */
export function saveFilter(jobId: string, profileId: string, reason: string): void {
  db.prepare(
    `UPDATE matches SET status = 'filtered', filter_reason = ?, generation = generation + 1
     WHERE job_id = ? AND profile_id = ?`,
  ).run(reason, jobId, profileId);
}

export function setUserState(jobId: string, profileId: string, state: UserState): boolean {
  // Marked as applied: the application starts today (unless it was already dated)
  const r = db.prepare(
    `UPDATE matches SET user_state = ?,
       applied_at = CASE WHEN ? = 'applied' THEN COALESCE(applied_at, ?) ELSE applied_at END,
       app_stage = CASE WHEN ? = 'applied' THEN COALESCE(app_stage, 'sent') ELSE app_stage END
     WHERE job_id = ? AND profile_id = ?`,
  ).run(state, state, now(), state, jobId, profileId);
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

/** Applications sent before `before` still waiting for an answer: never reminded, or put off until now */
export function followUpsDue(profileId: string, before: string): string[] {
  return (db.prepare(
    `SELECT job_id FROM matches
     WHERE profile_id = ? AND user_state = 'applied' AND app_stage = 'sent'
       AND ((app_reminded_at IS NULL AND applied_at < ?) OR (app_remind_after IS NOT NULL AND app_remind_after < ?))
     ORDER BY applied_at LIMIT 5`,
  ).all(profileId, before, now()) as { job_id: string }[]).map((r) => r.job_id);
}

export function markReminded(jobId: string, profileId: string): void {
  db.prepare('UPDATE matches SET app_reminded_at = ?, app_remind_after = NULL WHERE job_id = ? AND profile_id = ?').run(now(), jobId, profileId);
}

/** "Ricordamelo più avanti": one more reminder in `days` days */
export function snoozeReminder(jobId: string, profileId: string, days: number): void {
  db.prepare('UPDATE matches SET app_remind_after = ? WHERE job_id = ? AND profile_id = ?')
    .run(new Date(Date.now() + days * 86_400_000).toISOString(), jobId, profileId);
}

/** Where an application stands, from a Telegram button */
export function setAppStage(jobId: string, profileId: string, stage: AppStage): boolean {
  const r = db.prepare(`UPDATE matches SET app_stage = ?, app_remind_after = NULL WHERE job_id = ? AND profile_id = ? AND user_state = 'applied'`)
    .run(stage, jobId, profileId);
  return Number(r.changes) > 0;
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

/** Alerts that failed and haven't been sent since, oldest first */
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
    `SELECT notify_error AS error, job_id FROM matches WHERE notify_error IS NOT NULL AND notified_at IS NULL
     ORDER BY created_at DESC LIMIT 1`,
  ).get() as { error: string; job_id: string } | undefined;
  return r && { error: r.error, jobId: r.job_id };
}

export function clearNotifyError(jobId: string, profileId: string): void {
  db.prepare('UPDATE matches SET notify_error = NULL WHERE job_id = ? AND profile_id = ?').run(jobId, profileId);
}

/**
 * Put every match of a profile back in the queue (after the profile changed). Matches
 * already pending are re-queued too, so a score being computed with the old profile is dropped.
 */
export function resetMatches(profileId: string): number {
  const r = db.prepare(
    `UPDATE matches SET status = 'pending', filter_reason = NULL, error = NULL, attempts = 0,
            generation = generation + 1
     WHERE profile_id = ? AND status IN ('pending', 'scored', 'filtered', 'error')`,
  ).run(profileId);
  return Number(r.changes);
}

/** Settings kept per profile, as "<name>:<profile id>" (alerts on since, daily and weekly summaries sent, quiet-day line) */
const PROFILE_SETTINGS = ['notifyEnabledAt', 'digestSentOn', 'weekly', 'quietDay'];

/**
 * Remove what a profile left in a database (this one or a copy): its matches, i.e. scores, the AI's reasons
 * citing the CV, applications, notes and letters, and its settings. The jobs stay for the other profiles.
 */
export function forgetProfile(target: DatabaseSync, profileId: string): void {
  target.prepare('DELETE FROM matches WHERE profile_id = ?').run(profileId);
  const setting = target.prepare('DELETE FROM settings WHERE key = ?');
  for (const name of PROFILE_SETTINGS) setting.run(`${name}:${profileId}`);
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
    `UPDATE matches SET status = 'pending', filter_reason = NULL, error = NULL, attempts = 0,
            generation = generation + 1
     WHERE job_id = ? AND profile_id = ?`,
  ).run(jobId, profileId);
}

// Columns of the job shown with a match (not the description: that is loaded on demand)
const JOB_COLS = `j.source, j.title, j.company, j.location, j.url, j.posted_at, j.salary, j.contract, j.first_seen_at,
  j.part_time, j.posting_address, j.posting_lat, j.facts, j.full_text, length(trim(coalesce(j.description, ''))) AS description_len`;
// Company columns used for the workplace
const COMPANY_COLS = `c.address AS company_address, c.found AS company_found, c.lat AS company_lat, ci.info AS company_info`;
const companySince = () => new Date(Date.now() - COMPANY_WINDOW_DAYS * 86_400_000).toISOString();

export type MatchView = Match;

// The list rules of the web UI (shared/rules.ts) as SQL functions, so the archive is filtered, sorted and
// paged here exactly as the UI filters the other lists
const factsOf = (v: SQLOutputValue): JobFacts | null => (typeof v === 'string' ? (JSON.parse(v) as JobFacts) : null);
const textOf = (v: SQLOutputValue): string | null => (typeof v === 'string' ? v : null);
const employerIn = (company: SQLOutputValue, facts: SQLOutputValue) => employerOf({ company: textOf(company), facts: factsOf(facts) });
db.function('jr_place', { deterministic: true }, (location) => placeName(textOf(location)));
db.function('jr_search', { deterministic: true }, (title, company, location, facts) => searchText({
  title: textOf(title) ?? '', company: textOf(company), location: textOf(location), ...employerIn(company, facts),
}));
db.function('jr_named', { deterministic: true }, (company, facts) => (employerIn(company, facts).employer ? 1 : 0));

/** Matches with their job, company address and how many postings the company published recently */
function selectViews(where: string, tail: string, params: SQLInputValue[]): MatchView[] {
  const rows = db.prepare(
    `WITH recent AS (
       SELECT company_norm, COUNT(*) AS n FROM jobs
       WHERE company_norm IS NOT NULL AND duplicate_of IS NULL AND first_seen_at >= ?
       GROUP BY company_norm
     )
     SELECT m.*, ${JOB_COLS}, ${COMPANY_COLS}, r.n AS company_postings
     FROM matches m
     JOIN jobs j ON j.id = m.job_id
     LEFT JOIN companies c ON c.key = j.company_key
     LEFT JOIN company_info ci ON ci.key = j.company_key
     LEFT JOIN recent r ON r.company_norm = j.company_norm
     WHERE ${where} ${tail}`,
  ).all(companySince(), ...params) as Record<string, unknown>[];
  return rows.map((r) => toView(r));
}

/**
 * The lists the UI holds whole: every saved job and application, and "Da vedere" (new, not filtered, first
 * seen in the last INBOX_DAYS days, sent to Telegram or not). The archive is paged: listArchive().
 */
export function listMatches(profileId: string, at = Date.now()): MatchView[] {
  return selectViews(
    `m.profile_id = ? AND (m.user_state IN ('saved', 'applied')
       OR (m.user_state = 'new' AND m.status <> 'filtered' AND j.first_seen_at >= ?))`,
    'ORDER BY j.first_seen_at DESC',
    [profileId, inboxCutoff(at)],
  );
}

/** One archive list in SQL, as the UI's bucket() files a match */
function archiveWhere(bucket: ArchiveBucket, at: number): [string, SQLInputValue[]] {
  if (bucket === 'hidden') return [`m.user_state = 'hidden'`, []];
  if (bucket === 'filtered') return [`m.user_state = 'new' AND m.status = 'filtered'`, []];
  return [`m.user_state = 'new' AND m.status <> 'filtered' AND j.first_seen_at < ?`, [inboxCutoff(at)]];
}

/** Jobs in each archive list of a profile */
export function archiveCounts(profileId: string, at = Date.now()): Record<ArchiveBucket, number> {
  const r = db.prepare(
    `SELECT COALESCE(SUM(m.user_state = 'hidden'), 0) AS hidden,
            COALESCE(SUM(m.user_state = 'new' AND m.status = 'filtered'), 0) AS filtered,
            COALESCE(SUM(m.user_state = 'new' AND m.status <> 'filtered' AND j.first_seen_at < ?), 0) AS old
     FROM matches m JOIN jobs j ON j.id = m.job_id WHERE m.profile_id = ?`,
  ).get(inboxCutoff(at), profileId) as Record<ArchiveBucket, number>;
  return { hidden: r.hidden, old: r.old, filtered: r.filtered };
}

export interface ArchiveQuery {
  bucket: ArchiveBucket;
  sort: ListSort;
  /** A track id, 'other', or 'all' / undefined for any */
  track?: string;
  /** A place as placeName() writes it, or 'all' / undefined for any */
  place?: string;
  /** Max distance from home in km, 0 = any (jobs with no known distance always pass) */
  maxKm?: number;
  /** Words to look for, as the search box does */
  query?: string;
  offset: number;
  /** 0: only the counts */
  limit: number;
}

// The UI's orders: "Più adatti prima" (scored by score, then waiting, then the rest; same score: the posting
// that names its employer first) and "Più recenti prima" (posted, else found). The job id keeps pages stable.
const ARCHIVE_ORDER: Record<ListSort, string> = {
  score: `CASE m.status WHEN 'scored' THEN 1000 + COALESCE(m.score, 0) WHEN 'pending' THEN 500 ELSE 0 END DESC,
          jr_named(j.company, j.facts) DESC, j.first_seen_at DESC, m.job_id`,
  recent: 'COALESCE(j.posted_at, j.first_seen_at) DESC, m.job_id',
};

/** One page of an archive list with the UI's filters, how many jobs the list has, and its places */
export function listArchive(profileId: string, q: ArchiveQuery, at = Date.now()): ArchivePage {
  const from = 'FROM matches m JOIN jobs j ON j.id = m.job_id';
  const [bucketSql, bucketParams] = archiveWhere(q.bucket, at);
  const base = `m.profile_id = ? AND ${bucketSql}`;
  const baseParams: SQLInputValue[] = [profileId, ...bucketParams];
  const where = [base];
  const params = [...baseParams];
  if (q.track && q.track !== 'all') {
    where.push('m.track = ?');
    params.push(q.track);
  }
  if (q.place && q.place !== 'all') {
    where.push('jr_place(j.location) = ?');
    params.push(q.place);
  }
  if (q.maxKm && q.maxKm > 0) {
    where.push('(m.distance_km IS NULL OR m.distance_km <= ?)');
    params.push(q.maxKm);
  }
  const text = q.query?.trim().toLowerCase();
  if (text) {
    where.push('instr(jr_search(j.title, j.company, j.location, j.facts), ?) > 0');
    params.push(text);
  }
  const filtered = where.join(' AND ');
  const total = (db.prepare(`SELECT COUNT(*) AS n ${from} WHERE ${filtered}`).get(...params) as { n: number }).n;
  // The page's ids first (a narrow sort), then their whole rows
  const ids = q.limit > 0
    ? (db.prepare(`SELECT m.job_id ${from} WHERE ${filtered} ORDER BY ${ARCHIVE_ORDER[q.sort]} LIMIT ? OFFSET ?`)
      .all(...params, q.limit, q.offset) as { job_id: string }[]).map((r) => r.job_id)
    : [];
  const views = new Map(ids.length
    ? selectViews('m.profile_id = ? AND m.job_id IN (SELECT value FROM json_each(?))', '', [profileId, JSON.stringify(ids)])
      .map((v) => [v.jobId, v])
    : []);
  const places = db.prepare(`SELECT jr_place(j.location) AS place, COUNT(*) AS n ${from} WHERE ${base} GROUP BY 1`)
    .all(...baseParams) as { place: string; n: number }[];
  return {
    matches: ids.map((id) => views.get(id)).filter((v) => v !== undefined),
    total,
    counts: archiveCounts(profileId, at),
    places: places.map((r): [string, number] => [r.place, r.n]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
  };
}

/** Places of every posting found for a profile, most frequent first (suggestions for the accepted zones) */
export function seenPlaces(profileId: string): string[] {
  return (db.prepare(
    `SELECT jr_place(j.location) AS place, COUNT(*) AS n FROM matches m JOIN jobs j ON j.id = m.job_id
     WHERE m.profile_id = ? AND trim(COALESCE(j.location, '')) <> '' GROUP BY 1 ORDER BY n DESC, place`,
  ).all(profileId) as { place: string }[]).map((r) => r.place);
}

/** How many postings each excluded word discarded (the filter's reason, filters.ts), by word in lower case */
export function exclusionCounts(profileId: string): Record<string, number> {
  const rows = db.prepare(
    `SELECT filter_reason AS reason, COUNT(*) AS n FROM matches
     WHERE profile_id = ? AND filter_reason LIKE 'Escluso: contiene "%' GROUP BY filter_reason`,
  ).all(profileId) as { reason: string; n: number }[];
  const counts: Record<string, number> = {};
  for (const r of rows) {
    const word = /^Escluso: contiene "(.+)"$/.exec(r.reason)?.[1]?.toLowerCase();
    if (word) counts[word] = (counts[word] ?? 0) + r.n;
  }
  return counts;
}

/** Jobs that could still go out as alerts: scored from `minScore`, new, never sent, found since `since`; best first */
export function alertCandidates(profileId: string, since: string, minScore: number): MatchView[] {
  return selectViews(
    `m.profile_id = ? AND m.status = 'scored' AND m.user_state = 'new' AND m.notified_at IS NULL
       AND j.first_seen_at >= ? AND m.score >= ?`,
    'ORDER BY m.score DESC, j.first_seen_at DESC',
    [profileId, since, minScore],
  );
}

/** The best scored jobs found since `since`, sent before or not (resending to a cleaned-up channel), not hidden */
export function bestScored(profileId: string, since: string, minScore: number, trustMin: number, limit: number): MatchView[] {
  return selectViews(
    `m.profile_id = ? AND m.status = 'scored' AND m.user_state <> 'hidden' AND j.first_seen_at >= ?
       AND m.score >= ? AND (m.trust IS NULL OR m.trust >= ?)`,
    'ORDER BY m.score DESC, j.first_seen_at DESC LIMIT ?',
    [profileId, since, minScore, trustMin, limit],
  );
}

/** One match; with `withDescription` also the job's full description (the "Dettagli" panel) */
export function getMatch(jobId: string, profileId: string, withDescription = false): MatchView | undefined {
  const row = db.prepare(
    `SELECT m.*, ${JOB_COLS}, j.description, ${COMPANY_COLS},
            (SELECT COUNT(*) FROM jobs o WHERE o.company_norm = j.company_norm AND o.duplicate_of IS NULL
               AND o.first_seen_at >= ?) AS company_postings
     FROM matches m
     JOIN jobs j ON j.id = m.job_id
     LEFT JOIN companies c ON c.key = j.company_key
     LEFT JOIN company_info ci ON ci.key = j.company_key
     WHERE m.job_id = ? AND m.profile_id = ?`,
  ).get(companySince(), jobId, profileId) as Record<string, unknown> | undefined;
  if (!row) return undefined;
  const view = toView(row);
  if (withDescription) {
    view.description = (row.description as string | null) ?? null;
    view.contacts = extractContacts(view.description ?? '');
    view.letter = typeof row.letter === 'string' ? (JSON.parse(row.letter) as CoverLetter) : null;
  }
  return view;
}

export function saveLetter(jobId: string, profileId: string, letter: CoverLetter): void {
  db.prepare('UPDATE matches SET letter = ? WHERE job_id = ? AND profile_id = ?').run(JSON.stringify(letter), jobId, profileId);
}

function toView(r: Record<string, unknown>): MatchView {
  const parse = (v: unknown): string[] => (typeof v === 'string' ? JSON.parse(v) : []);
  const facts = typeof r.facts === 'string' ? (JSON.parse(r.facts) as JobFacts) : null;
  const roles = parse(r.roles);
  const view: MatchView = {
    ...employerOf({ company: r.company as string | null, facts }),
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
    application: typeof r.applied_at === 'string'
      ? {
        at: r.applied_at,
        stage: (r.app_stage as AppStage | null) ?? 'sent',
        notes: (r.app_notes as string | null) ?? '',
        remindedAt: (r.app_reminded_at as string | null) ?? null,
      }
      : null,
    notifiedAt: r.notified_at as string | null,
    trust: r.trust as number | null,
    trustNotes: parse(r.trust_notes),
    companyAddress: (r.company_address as string | null) ?? null,
    ...companyLinks(r.company_info),
    companyPostings: Number(r.company_postings ?? 0),
    telegramMessageId: r.telegram_message_id as number | null,
    retryAfter: (r.retry_after as string | null) ?? null,
    roles,
    facts,
    pay: null,
    distanceKm: (r.distance_km as number | null) ?? null,
    distancePrecise: r.distance_precise === 1,
    ...workplaceOf(r),
    busMinutes: (r.bus_minutes as number | null) ?? null,
    busApprox: typeof r.bus_key === 'string' && r.bus_key.startsWith('area|'),
    partTime: r.part_time === 1,
    excerpt: r.full_text !== 1 && isExcerptText(r.source as string, Number(r.description_len ?? 0)),
  };
  view.pay = payView({ ...view, facts, roles });
  return view;
}

function companyLinks(json: unknown): Pick<MatchView, 'companyAbout' | 'companySite' | 'companyWiki' | 'companyBraveAt'> {
  const info = typeof json === 'string' ? (JSON.parse(json) as CompanyInfo) : undefined;
  return {
    companyAbout: info?.about ?? null, companySite: info?.site?.url ?? null, companyWiki: info?.wiki?.url ?? null,
    companyBraveAt: info?.braveAt ?? null,
  };
}

export function getCompanyInfo(key: string): CompanyInfo | undefined {
  const r = db.prepare('SELECT info FROM company_info WHERE key = ?').get(key) as { info: string } | undefined;
  return r ? (JSON.parse(r.info) as CompanyInfo) : undefined;
}

const REFRESH_SCOPE: Record<CompanyRefreshScope, string> = {
  saved: `m.user_state IN ('saved', 'applied')`,
  good: `m.status = 'scored' AND m.score >= ${SCORE_OK} AND m.user_state <> 'hidden'`,
  all: `m.status = 'scored' AND m.user_state <> 'hidden'`,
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

/** Best known workplace: typed by the user, the company on the map (not a staffing agency), the posting, else the area */
function workplaceOf(r: Record<string, unknown>): Pick<MatchView, 'workAddress' | 'workSource'> {
  if (r.work_lat !== null && r.work_lat !== undefined) return { workAddress: r.work_address as string, workSource: 'manual' };
  if (r.company_found === 1 && r.company_lat !== null && !isStaffingAgency(r.company as string | null)) {
    return { workAddress: r.company_address as string, workSource: 'company' };
  }
  if (r.posting_lat !== null && r.posting_lat !== undefined) return { workAddress: r.posting_address as string, workSource: 'posting' };
  return { workAddress: null, workSource: 'area' };
}

// ---- workplace -------------------------------------------------------------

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
  bus_minutes: number | null;
  bus_key: string | null;
  score: number | null;
  full_text: number;
}

const WORKPLACE_SELECT = `
  SELECT m.job_id, j.title, j.company, j.location, j.url, j.source, j.description, j.full_text, j.company_key, j.part_time,
         m.work_address, m.work_lat, m.work_lon, j.posting_address, j.posting_lat, j.posting_lon, j.posting_checked_at,
         c.found AS company_found, c.address AS company_address, c.lat AS company_lat, c.lon AS company_lon,
         c.lookup_v AS company_lookup_v, c.checked_at AS company_checked_at, m.bus_minutes, m.bus_key, m.score
  FROM matches m JOIN jobs j ON j.id = m.job_id LEFT JOIN companies c ON c.key = j.company_key`;

export function getWorkplaceRow(jobId: string, profileId: string): WorkplaceRow | undefined {
  return db.prepare(`${WORKPLACE_SELECT} WHERE m.job_id = ? AND m.profile_id = ?`).get(jobId, profileId) as WorkplaceRow | undefined;
}

/** Scored matches worth an itinerary (score from `minScore`), best first */
export function workplaceCandidates(profileId: string, minScore: number): WorkplaceRow[] {
  return db.prepare(
    `${WORKPLACE_SELECT} WHERE m.profile_id = ? AND m.status = 'scored' AND m.score >= ? AND m.user_state != 'hidden'
     ORDER BY m.score DESC, j.first_seen_at DESC`,
  ).all(profileId, minScore) as unknown as WorkplaceRow[];
}

export function setPostingAddress(jobId: string, address: string | null, coords: { lat: number; lon: number } | null): void {
  db.prepare('UPDATE jobs SET posting_address = ?, posting_lat = ?, posting_lon = ?, posting_checked_at = ? WHERE id = ?')
    .run(address, coords?.lat ?? null, coords?.lon ?? null, now(), jobId);
}

export function setManualWorkplace(jobId: string, profileId: string, address: string | null, coords: { lat: number; lon: number } | null): void {
  db.prepare('UPDATE matches SET work_address = ?, work_lat = ?, work_lon = ? WHERE job_id = ? AND profile_id = ?')
    .run(address, coords?.lat ?? null, coords?.lon ?? null, jobId, profileId);
}

export function setBusMinutes(jobId: string, profileId: string, minutes: number | null, key: string | null): void {
  db.prepare('UPDATE matches SET bus_minutes = ?, bus_key = ? WHERE job_id = ? AND profile_id = ?').run(minutes, key, jobId, profileId);
}

// ---- source status ---------------------------------------------------------

/**
 * One search run of a source. `ok`: at least one of its searches answered (then last_ok_at moves on, even when
 * others failed); `error`: what failed in the run, if anything. A run that worked with some errors is "partial":
 * last_ok_at equals last_run_at and last_error is set.
 */
export function recordSourceRun(source: SourceId, run: { found: number; fresh: number; ok: boolean; error?: string }): void {
  const t = now();
  const { found, fresh, ok, error } = run;
  db.prepare(
    `INSERT INTO source_status (source, last_run_at, last_ok_at, last_error, last_found, last_new, zero_runs)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (source) DO UPDATE SET
       last_run_at = excluded.last_run_at,
       last_ok_at  = COALESCE(excluded.last_ok_at, source_status.last_ok_at),
       last_error  = excluded.last_error,
       last_found  = excluded.last_found,
       last_new    = excluded.last_new,
       zero_runs   = CASE WHEN excluded.last_ok_at IS NOT NULL AND excluded.last_found = 0
                          THEN source_status.zero_runs + 1 ELSE 0 END`,
  ).run(source, t, ok ? t : null, error ?? null, found, fresh, ok && found === 0 ? 1 : 0);
}

export interface SourceStatusRow {
  source: SourceId;
  last_run_at: string | null;
  last_ok_at: string | null;
  last_error: string | null;
  last_found: number | null;
  last_new: number | null;
  zero_runs: number;
}

export function sourceStatuses(): SourceStatusRow[] {
  return db.prepare('SELECT * FROM source_status').all() as unknown as SourceStatusRow[];
}

// ---- activity, for the health checks and the weekly summary ------------------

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

export function weekStats(profileId: string, since: string, minScore: number, trustMin: number): WeekStats {
  const one = (sql: string, ...params: (string | number)[]) => (db.prepare(sql).get(profileId, ...params) as { n: number }).n;
  return {
    seen: one(`SELECT COUNT(*) AS n FROM matches m JOIN jobs j ON j.id = m.job_id WHERE m.profile_id = ? AND j.first_seen_at >= ?`, since),
    good: one(`SELECT COUNT(*) AS n FROM matches m JOIN jobs j ON j.id = m.job_id WHERE m.profile_id = ? AND j.first_seen_at >= ?
               AND m.status = 'scored' AND m.score >= ? AND (m.trust IS NULL OR m.trust >= ?)`, since, minScore, trustMin),
    saved: one(`SELECT COUNT(*) AS n FROM matches WHERE profile_id = ? AND user_state = 'saved'`),
    applied: one(`SELECT COUNT(*) AS n FROM matches WHERE profile_id = ? AND user_state = 'applied' AND applied_at >= ?`, since),
    waiting: one(`SELECT COUNT(*) AS n FROM matches WHERE profile_id = ? AND user_state = 'applied' AND app_stage = 'sent'`),
    interviews: one(`SELECT COUNT(*) AS n FROM matches WHERE profile_id = ? AND user_state = 'applied' AND app_stage IN ('interview', 'offer')`),
  };
}

// ---- settings --------------------------------------------------------------

export function getSetting(key: string): string | undefined {
  return (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value;
}

export function setSetting(key: string, value: string): void {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
    .run(key, value);
}
