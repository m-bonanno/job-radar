import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config, VERSION } from '../config.ts';
import { registerFunctions } from './functions.ts';
import { migrate, SCHEMA_VERSION } from './migrations.ts';

// The database file (data/job-radar.db), opened once per start and brought to the current schema, and its
// copies in data/backups: one a day, kept for a week (backups.ts), and one before the first start of a new
// version or a schema change, kept for the last three (made here, before anything changes).

export const DB_PATH = resolve(config.dataDir, 'job-radar.db');
export const BACKUP_DIR = resolve(config.dataDir, 'backups');
const KEEP_DAILY = 7;
const KEEP_UPGRADE = 3;
export const DAILY = /^job-radar-\d{4}-\d{2}-\d{2}\.db$/;
// "job-radar-v0.26.1-before-v0.27.0.db", "job-radar-before-schema-5.db", the older "job-radar-before-v0.20.0.db"
export const UPGRADE = /^job-radar-.*before-.+\.db$/;

/**
 * Keep the newest `keep` copies whose names match: by time, as names don't sort by version ("v0.9.0" after
 * "v0.10.0"). The copy just made is always the newest (the old file is removed before VACUUM INTO).
 */
function prune(dir: string, pattern: RegExp, keep: number): void {
  const files = readdirSync(dir).filter((f) => pattern.test(f))
    .map((f) => ({ f, t: statSync(resolve(dir, f)).mtimeMs }))
    .sort((a, b) => a.t - b.t || a.f.localeCompare(b.f, undefined, { numeric: true }));
  for (const { f } of files.slice(0, -keep)) rmSync(resolve(dir, f), { force: true });
}

/** A consistent copy of a database (VACUUM INTO, so the WAL is included) to <dir>/<name>; returns the path */
export function copyDatabase(target: DatabaseSync, name: string, dir = BACKUP_DIR): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = resolve(dir, name);
  rmSync(path, { force: true });
  target.exec(`VACUUM INTO '${path.replace(/'/g, "''")}'`);
  chmodSync(path, 0o600);
  prune(dir, DAILY, KEEP_DAILY);
  prune(dir, UPGRADE, KEEP_UPGRADE);
  return path;
}

/** A version that names a release ("0.27.0"; not "dev" builds or the "latest" image) */
const isRelease = (v: string | undefined): v is string => v !== undefined && /^\d/.test(v);
const safeName = (v: string) => v.replace(/[^\w.+-]+/g, '_');

/**
 * Open a database file (a new one when missing) and bring it to the current schema, as every start does. An
 * existing database is copied to backups/ next to it first, untouched, on the first start of a new version or
 * when a migration is about to run.
 */
export function openDatabase(path: string): DatabaseSync {
  const existed = existsSync(path);
  // Waits up to 5 s for a lock (e.g. a timetable import running next to the app) instead of failing
  const target = new DatabaseSync(path, { timeout: 5000 });
  const dir = resolve(dirname(path), 'backups');

  /** The copy before an upgrade: a failure is logged, it never stops the start */
  const upgradeCopy = (name: string): boolean => {
    try {
      copyDatabase(target, name, dir);
      return true;
    } catch (err) {
      console.error('[backup] before upgrade:', err instanceof Error ? err.message : err);
      return false;
    }
  };

  // First start of a new version: copy the database before its migrations run, named after both versions
  // ("job-radar-v0.26.1-before-v0.27.0.db": the database as 0.26.1 left it)
  let copied = false;
  let last: string | undefined;
  try {
    last = (target.prepare(`SELECT value FROM settings WHERE key = 'appVersion'`).get() as { value: string } | undefined)?.value;
  } catch {
    // no settings table yet: a new database
  }
  if (existed && last !== VERSION) {
    const from = isRelease(last) ? `v${safeName(last)}-` : '';
    const to = isRelease(VERSION) ? `v${safeName(VERSION)}` : safeName(VERSION);
    copied = upgradeCopy(`job-radar-${from}before-${to}.db`);
  }

  target.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
  `);
  migrate(target, () => {
    // The schema changes under the same version name (a development build): copied first all the same
    if (existed && !copied) copied = upgradeCopy(`job-radar-before-schema-${SCHEMA_VERSION}.db`);
  });
  target.prepare(`INSERT INTO settings (key, value) VALUES ('appVersion', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`)
    .run(VERSION);
  registerFunctions(target);
  return target;
}

export const db = openDatabase(DB_PATH);

/** The schema version a database is at (its PRAGMA user_version) */
export function schemaVersion(target: DatabaseSync = db): number {
  return (target.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
}
