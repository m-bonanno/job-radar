import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, utimesSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.ts';
import { forgetProfile } from './db.ts';
import { log } from './log.ts';
import { listProfiles } from './profiles.ts';

// The profiles and their CVs are copied too, next to the database copies (db.ts) in data/backups: once a day
// into profiles-YYYY-MM-DD/, laid out as in private/ (profiles/<id>.json, each CV at its path), the last 7
// kept. A deleted profile leaves every copy at once: its rows go from the database copies, its file and the
// CVs uploaded for it from the profile copies (they wait 30 days in private/.deleted instead: profiles.ts).

const BACKUP_DIR = resolve(config.dataDir, 'backups');
const KEEP_PROFILE_COPIES = 7;
const PROFILE_COPY = /^profiles-\d{4}-\d{2}-\d{2}$/;

/** Today's copy of the profiles and their CVs, once a day (from the daily maintenance); returns its folder */
export function backupProfiles(day: string): string | undefined {
  const dest = resolve(BACKUP_DIR, `profiles-${day}`);
  if (existsSync(dest)) return undefined;
  // Written aside and renamed when complete: a copy that stopped halfway is never taken for a good one
  const tmp = resolve(BACKUP_DIR, 'profiles.tmp');
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(resolve(tmp, 'profiles'), { recursive: true, mode: 0o700 });
  // Every profile file, a broken one too (it may be the one to restore)
  for (const f of readdirSync(config.profilesDir).filter((f) => f.endsWith('.json'))) {
    cpSync(resolve(config.profilesDir, f), resolve(tmp, 'profiles', f));
  }
  // The CVs the profiles use, wherever they are in private/
  for (const file of new Set(listProfiles().flatMap((p) => p.cvFiles))) {
    const from = resolve(config.privateDir, file);
    const inside = relative(config.privateDir, from);
    if (!existsSync(from) || inside.startsWith('..') || isAbsolute(inside)) continue;
    mkdirSync(dirname(resolve(tmp, inside)), { recursive: true, mode: 0o700 });
    cpSync(from, resolve(tmp, inside));
  }
  renameSync(tmp, dest);
  const copies = readdirSync(BACKUP_DIR).filter((f) => PROFILE_COPY.test(f)).sort();
  for (const f of copies.slice(0, -KEEP_PROFILE_COPIES)) rmSync(resolve(BACKUP_DIR, f), { recursive: true, force: true });
  return dest;
}

/**
 * Remove a deleted profile from every copy in data/backups: its rows from each database copy (then VACUUM,
 * so no free page keeps them), its file and the CVs uploaded for it from each profile copy. A database copy
 * that can't be cleaned is deleted. The other profiles' data in the copies stays.
 */
export function forgetInBackups(profileId: string): { cleaned: number; removed: number } {
  const done = { cleaned: 0, removed: 0 };
  if (!existsSync(BACKUP_DIR)) return done;
  for (const name of readdirSync(BACKUP_DIR)) {
    const path = resolve(BACKUP_DIR, name);
    if (PROFILE_COPY.test(name)) {
      rmSync(resolve(path, 'profiles', `${profileId}.json`), { force: true });
      rmSync(resolve(path, 'cv', profileId), { recursive: true, force: true });
      continue;
    }
    // A profile copy left halfway (the app stopped while writing it)
    if (name === 'profiles.tmp') {
      rmSync(path, { recursive: true, force: true });
      continue;
    }
    if (!name.endsWith('.db')) continue;
    const { atimeMs, mtimeMs } = statSync(path);
    try {
      const copy = new DatabaseSync(path, { timeout: 5000 });
      try {
        forgetProfile(copy, profileId);
        copy.exec('VACUUM');
      } finally {
        copy.close();
      }
      // The copy keeps its date: copies are kept and shown by age
      utimesSync(path, atimeMs / 1000, mtimeMs / 1000);
      done.cleaned++;
    } catch (err) {
      rmSync(path, { force: true });
      for (const extra of ['-wal', '-shm', '-journal']) rmSync(`${path}${extra}`, { force: true });
      done.removed++;
      log(`[backup] ${name} couldn't be cleaned, deleted:`, err instanceof Error ? err.message : err);
    }
  }
  return done;
}
