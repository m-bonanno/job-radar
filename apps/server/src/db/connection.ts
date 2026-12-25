import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config, PACKAGE, VERSION } from '../config.ts';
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
 * "v0.10.0"). The copy just made is always the newest.
 */
function prune(dir: string, pattern: RegExp, keep: number): void {
  const files = readdirSync(dir).filter((f) => pattern.test(f))
    .map((f) => ({ f, stat: statSync(resolve(dir, f)) }))
    .sort((a, b) => a.stat.mtimeMs - b.stat.mtimeMs || a.f.localeCompare(b.f, undefined, { numeric: true }));
  // An empty one is a copy that failed, left by releases up to 0.71.2: it doesn't take a sound one's place
  const sound = files.filter(({ stat }) => stat.size);
  for (const { f } of files.filter((x) => !sound.slice(-keep).includes(x))) rmSync(resolve(dir, f), { force: true });
}

/**
 * A consistent copy of a database (VACUUM INTO, so the WAL is included) to <dir>/<name>; returns the path. Written aside
 * and renamed when whole: one that fails (a damaged page, a full disk) leaves nothing to take for a good copy
 */
export function copyDatabase(target: DatabaseSync, name: string, dir = BACKUP_DIR): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = resolve(dir, name);
  // A .db too: if the app stops halfway, a profile deleted meanwhile leaves it like the others (forgetInBackups)
  const tmp = resolve(dir, 'copying.db');
  const clear = () => ['', '-journal'].forEach((side) => rmSync(tmp + side, { force: true }));
  clear();
  try {
    target.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    chmodSync(tmp, 0o600);
    renameSync(tmp, path);
  } finally {
    clear();
  }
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

// ---- a start that fails (#163) ----
// The desktop app has no terminal: when the database can't be opened, the server tells its shell why before it stops,
// with a line on its output (as updates.ts asks for updates), and the shell shows a message in Italian with what can be
// done: put back a copy, open the data folder, download the version before. After the person chose a copy, the shell
// starts the server again with it in JOB_RADAR_RESTORE (config.restoreCopy).

/** Why the database couldn't be opened: a damaged file, a step of the schema that failed, a folder that can't be written */
export type OpenFailure = 'damaged' | 'migration' | 'disk';

// SQLite's primary result codes (node:sqlite gives the extended code as errcode), and the system's for a folder
const DAMAGED_CODES = new Set([11 /* CORRUPT */, 26 /* NOTADB */]);
const DISK_CODES = new Set([3 /* PERM */, 8 /* READONLY */, 10 /* IOERR */, 13 /* FULL */, 14 /* CANTOPEN */]);
const DISK_ERRNOS = new Set(['ENOSPC', 'EDQUOT', 'EACCES', 'EPERM', 'EROFS']);

/** The failure behind an error of openDatabase (its causes too: a damaged file may show in a step); null: another one */
export function failureOf(err: unknown): OpenFailure | null {
  for (let e: unknown = err; e instanceof Error; e = e.cause) {
    const { errcode, code } = e as { errcode?: unknown; code?: unknown };
    if (typeof errcode === 'number' && DAMAGED_CODES.has(errcode & 0xff)) return 'damaged';
    if (typeof errcode === 'number' && DISK_CODES.has(errcode & 0xff)) return 'disk';
    if (typeof code === 'string' && DISK_ERRNOS.has(code)) return 'disk';
  }
  return err instanceof Error && err.name === 'MigrationError' ? 'migration' : null;
}

/** No room left to write: the one failure that passes by itself, as soon as there is room again */
export function diskFull(err: unknown): boolean {
  for (let e: unknown = err; e instanceof Error; e = e.cause) {
    const { errcode, code } = e as { errcode?: unknown; code?: unknown };
    if (errcode === 13 /* SQLite's FULL */ || code === 'ENOSPC' || code === 'EDQUOT') return true;
  }
  return false;
}

/** The database's copies, newest first */
function copiesOf(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => DAILY.test(f) || UPGRADE.test(f))
    .map((f) => ({ f, t: statSync(resolve(dir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t)
    .map(({ f }) => f);
}

/** The newest copy SQLite reads whole (quick_check), and when it was made; null when there is none */
export function goodCopy(dir = BACKUP_DIR): { file: string; at: Date } | null {
  for (const file of copiesOf(dir)) {
    const path = resolve(dir, file);
    try {
      const copy = new DatabaseSync(path, { readOnly: true });
      try {
        // To SQLite an empty file is sound: releases up to 0.71.2 left one when a copy failed
        if (!copy.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()) continue;
        const rows = copy.prepare('PRAGMA quick_check').all() as { quick_check: string }[];
        if (rows.length === 1 && rows[0]!.quick_check === 'ok') return { file, at: statSync(path).mtime };
      } finally {
        copy.close();
      }
    } catch {
      // not a database, or damaged too: the one before
    }
  }
  return null;
}

/** The version this one replaced, from the copy made before its first start ("job-radar-v0.26.1-before-v0.27.0.db") */
export function previousVersion(files: string[], version = VERSION): string | null {
  for (const f of files) {
    const m = /^job-radar-v(.+)-before-v(.+)\.db$/.exec(f);
    if (m && m[2] === safeName(version)) return m[1]!;
  }
  return null;
}

/** When a copy was made, as the message says it: "4 dicembre 2026 alle ore 18:40" */
export function copyDate(at: Date): string {
  return at.toLocaleString('it-IT', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** The line that tells the shell why the start failed (main.rs reads it); null when it is none of those */
export function failureLine(failure: OpenFailure | null, dir = BACKUP_DIR): string | null {
  if (failure === 'damaged') {
    const copy = goodCopy(dir);
    return `@job-radar-shell failed damaged${copy ? ` ${copy.file} ${copyDate(copy.at)}` : ''}\n`;
  }
  if (failure === 'migration') {
    const before = previousVersion(copiesOf(dir));
    return `@job-radar-shell failed migration${before ? ` ${before}` : ''}\n`;
  }
  return failure === 'disk' ? '@job-radar-shell failed disk\n' : null;
}

/**
 * Puts a copy back in place of the database, as the person chose after a failed start. The file it replaces (with its
 * WAL, which belongs to it) is kept beside it as job-radar-damaged-<when>.db, so nothing is lost; returns that name
 */
export function restoreCopy(name: string, path = DB_PATH, dir = resolve(dirname(path), 'backups'), now = new Date()): string {
  if (basename(name) !== name || !(DAILY.test(name) || UPGRADE.test(name))) throw new Error(`not a copy of the database: ${name}`);
  const copy = resolve(dir, name);
  if (!existsSync(copy)) throw new Error(`no copy ${name} in ${dir}`);
  const kept = resolve(dirname(path), `job-radar-damaged-${now.toISOString().replace(/\D/g, '').slice(0, 14)}.db`);
  // Copied aside first: with no room for it (or no right to read it) the file in use stays where it is
  const incoming = `${path}.tmp`;
  try {
    copyFileSync(copy, incoming);
    chmodSync(incoming, 0o600);
  } catch (err) {
    rmSync(incoming, { force: true });
    throw err;
  }
  for (const side of ['', '-wal', '-shm']) if (existsSync(path + side)) renameSync(path + side, kept + side);
  renameSync(incoming, path);
  return basename(kept);
}

/** The database of this run: the chosen copy put back first, if any; when either can't be done, the shell hears why */
function openAtStart(): DatabaseSync {
  try {
    if (config.restoreCopy) {
      const kept = restoreCopy(config.restoreCopy);
      console.log(`[backup] put back ${config.restoreCopy}; the file it replaced is kept as data/${kept}`);
    }
    return openDatabase(DB_PATH);
  } catch (err) {
    const line = PACKAGE === 'desktop' ? failureLine(failureOf(err)) : null;
    // Written at once: the server stops right after, and a pipe's writes may wait (macOS)
    if (line) {
      try {
        writeSync(1, line);
      } catch {
        // no shell to hear it: the log has the error
      }
    }
    throw err;
  }
}

export const db = openAtStart();

/** The schema version a database is at (its PRAGMA user_version) */
export function schemaVersion(target: DatabaseSync = db): number {
  return (target.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
}
