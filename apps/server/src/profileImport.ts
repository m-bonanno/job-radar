import { cpSync, existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { config } from './config.ts';
import { db, importedAs, importProfileRow, saveCvText } from './db.ts';
import { log, logError } from './log.ts';
import { cvTextFromFile, IMPORTED_DIR, move, newProfileId, PROFILE_ID, stamp, validateProfile } from './profiles.ts';
import type { Profile } from './types.ts';

// The profile files of older releases (private/profiles/<id>.json, the id made from the person's name) come into
// the database once, at the start, each under a random id: its matches, ratings, what the ratings taught and its
// marks in settings follow it (one transaction per profile), the CVs uploaded for it are copied to
// private/cv/<new id>/ and their text kept. Then the file and the old CV folder wait 30 days in
// private/.imported/profiles-<time>/ (profiles.ts purges them). A file imported before (its id is a profile's
// legacy_id: the app stopped before moving it) is only moved; a broken one stays where it is, logged.

/** The folder a CV uploaded from the UI is in, for a profile id */
const cvFolder = (id: string) => resolve(config.privateDir, 'cv', id);

/** Bring in the profile files left in private/profiles; returns how many came in */
export async function importProfileFiles(now = new Date()): Promise<number> {
  let files: string[];
  try {
    files = readdirSync(config.profilesDir).filter((f) => f.endsWith('.json'));
  } catch {
    return 0;
  }
  const dest = resolve(IMPORTED_DIR, `profiles-${stamp(now)}`);
  let imported = 0;
  for (const f of files) {
    const path = resolve(config.profilesDir, f);
    let profile: Profile;
    try {
      const raw = JSON.parse(readFileSync(path, 'utf8')) as unknown;
      const id = (raw as { id?: unknown })?.id;
      const checked = validateProfile(raw, typeof id === 'string' ? id : f.slice(0, -'.json'.length));
      if (typeof checked === 'string') throw new Error(checked);
      profile = checked;
    } catch (err) {
      logError(`[profiles] a profile file in private/profiles can't be read, left there: ${err instanceof Error ? err.message : err}`);
      continue;
    }
    const legacy = profile.id;
    if (!importedAs(legacy)) {
      try {
        await importOne(profile);
        imported++;
      } catch (err) {
        // Left where it is: tried again at the next start
        logError(`[profiles] a profile file couldn't be moved into the database: ${err instanceof Error ? err.message : err}`);
        continue;
      }
    }
    move(path, resolve(dest, 'profiles', f));
    if (PROFILE_ID.test(legacy) && existsSync(cvFolder(legacy))) move(cvFolder(legacy), resolve(dest, 'cv', legacy));
  }
  if (imported) log(`[profiles] ${imported} profile file(s) moved into the database, under new ids; the files wait 30 days in private/.imported`);
  return imported;
}

/** One profile file into the database under a new id */
async function importOne(old: Profile): Promise<void> {
  const id = newProfileId();
  const legacy = old.id;
  const from = `cv/${legacy}/`;
  const { home } = old;
  // Given as the town alone, it may stand in the middle of its province: step 33 of migrations.ts has moved those of the
  // database, and this one is looked up again at this same start (initDistances)
  const townOnly = home && !home.pinned && !/\d/.test(home.address) && (home.precision ?? 'area') === 'area';
  const profile: Profile = {
    ...old,
    id,
    cvFiles: old.cvFiles.map((file) => (file.startsWith(from) ? `cv/${id}/${file.slice(from.length)}` : file)),
    ...(townOnly && { home: { address: home.address } }),
  };
  // The CVs uploaded for it go to their new folder (copied: the old one moves away only once the rows are in)
  if (existsSync(cvFolder(legacy))) cpSync(cvFolder(legacy), cvFolder(id), { recursive: true });
  // Their text is read first: reading a PDF can't be part of the transaction. One that can't be read now is read
  // when the AI first needs it.
  const texts = new Map<string, string>();
  for (const file of profile.cvFiles) {
    try {
      const text = await cvTextFromFile(file);
      if (text !== undefined) texts.set(file, text);
    } catch (err) {
      logError(`[profiles] a CV couldn't be read while moving its profile: ${err instanceof Error ? err.message : err}`);
    }
  }
  db.exec('BEGIN');
  try {
    importProfileRow(legacy, id, JSON.stringify(profile));
    for (const [file, text] of texts) saveCvText(id, file, text);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    rmSync(cvFolder(id), { recursive: true, force: true });
    throw err;
  }
}
