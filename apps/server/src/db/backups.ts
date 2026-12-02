import { existsSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { BACKUP_DIR, copyDatabase, DAILY, db, UPGRADE } from './connection.ts';
import { getSetting, setSetting } from './settings.ts';

// The daily copy of the database in data/backups, and what «Stato» says about the copies (the copy before an
// upgrade is made when the database opens: connection.ts)

/** Copy the database to data/backups/<name>; returns the path */
export const backupDb = (name: string): string => copyDatabase(db, name);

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
