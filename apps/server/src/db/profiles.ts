import type { DatabaseSync } from 'node:sqlite';
import { db } from './connection.ts';
import { profileKeys } from './settings.ts';
import { cleanCv } from '../../../../shared/cv.ts';
import type { CvDoc } from '../../../../shared/types.ts';

// The profiles (their JSON, validated by ../profiles.ts), the text read from their CVs and the CV as fields (#264). A
// deleted profile leaves them all at once (its JSON waits 30 days in private/.deleted instead), in the database copies too.

export interface ProfileRow {
  id: string;
  data: string;
  legacy_id: string | null;
  created_at: string;
  updated_at: string;
}

export function profileRows(): ProfileRow[] {
  return db.prepare('SELECT * FROM profiles').all() as unknown as ProfileRow[];
}

export function profileRow(id: string): ProfileRow | undefined {
  return db.prepare('SELECT * FROM profiles WHERE id = ?').get(id) as ProfileRow | undefined;
}

/** Write a profile's JSON (a new one gets its creation time) */
export function writeProfileRow(id: string, data: string, now = new Date().toISOString()): void {
  db.prepare(
    `INSERT INTO profiles (id, data, created_at, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
  ).run(id, data, now, now);
}

/** The id a profile had as a file in private/profiles (made from the person's name), if it was imported */
export function legacyIdOf(id: string): string | undefined {
  return (db.prepare('SELECT legacy_id FROM profiles WHERE id = ?').get(id) as { legacy_id: string | null } | undefined)?.legacy_id ?? undefined;
}

/** The profile a file of private/profiles became, if it was imported already */
export function importedAs(legacyId: string): string | undefined {
  return (db.prepare('SELECT id FROM profiles WHERE legacy_id = ?').get(legacyId) as { id: string } | undefined)?.id;
}

/**
 * Bring in a profile from its file under a new id: its row, and every row and mark that had the old id (matches,
 * ratings, what the ratings taught, the marks in settings). Run inside the import's transaction.
 */
export function importProfileRow(legacyId: string, id: string, data: string, now = new Date().toISOString()): void {
  db.prepare('INSERT INTO profiles (id, data, legacy_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(id, data, legacyId, now, now);
  for (const table of ['matches', 'ratings', 'taste']) {
    db.prepare(`UPDATE ${table} SET profile_id = ? WHERE profile_id = ?`).run(id, legacyId);
  }
  const rename = db.prepare('UPDATE settings SET key = ? WHERE key = ?');
  const [from, to] = [profileKeys(legacyId), profileKeys(id)];
  from.forEach((key, i) => rename.run(to[i]!, key));
}

// ---- the text of the CVs -----------------------------------------------------------

export function cvTextOf(profileId: string, file: string): string | undefined {
  return (db.prepare('SELECT text FROM cv_files WHERE profile_id = ? AND file = ?').get(profileId, file) as { text: string } | undefined)?.text;
}

/** «Il tuo CV» (#264): the CV as fields, none until saved once */
export function cvDocOf(profileId: string): CvDoc | null {
  const row = db.prepare('SELECT doc FROM cv_docs WHERE profile_id = ?').get(profileId) as { doc: string } | undefined;
  // Every field, in the order a save answers them: the page compares the two as text
  return row ? cleanCv(JSON.parse(row.doc)) : null;
}

export function saveCvDoc(profileId: string, doc: CvDoc): void {
  db.prepare(
    `INSERT INTO cv_docs (profile_id, doc, updated_at) VALUES (?, ?, ?)
     ON CONFLICT (profile_id) DO UPDATE SET doc = excluded.doc, updated_at = excluded.updated_at`,
  ).run(profileId, JSON.stringify(doc), doc.updatedAt);
}

/** Keep the text read from a CV (file: its path inside private/) */
export function saveCvText(profileId: string, file: string, text: string, now = new Date().toISOString()): void {
  db.prepare(
    `INSERT INTO cv_files (profile_id, file, text, chars, added_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (profile_id, file) DO UPDATE SET text = excluded.text, chars = excluded.chars`,
  ).run(profileId, file, text, text.replace(/\s+/g, ' ').trim().length, now);
}

/** The CV texts of a profile that its list of CVs no longer has */
export function dropCvTexts(profileId: string, keep: readonly string[]): void {
  db.prepare('DELETE FROM cv_files WHERE profile_id = ? AND file NOT IN (SELECT value FROM json_each(?))').run(profileId, JSON.stringify(keep));
}

/** Forget a profile's row and CV texts, here or in a database copy (an older copy may not have the tables) */
export function forgetProfileRows(target: DatabaseSync, profileId: string): void {
  const has = (table: string) => target.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== undefined;
  // The credit of its own key (aiSpend.ts), in the settings and in the bell, while the key's row is still there, and the
  // bell's problem of its AI's limit; the profile's other rows go with it (cascade)
  if (has('profile_ai')) {
    target.prepare("DELETE FROM settings WHERE key IN (SELECT 'ai-balance:' || key_hint FROM profile_ai WHERE profile_id = ?)").run(profileId);
  }
  if (has('notifications')) {
    target.prepare(`DELETE FROM notifications WHERE kind = 'problem' AND (target LIKE '%:' || ?1
      OR target IN (SELECT 'ai-balance:' || key_hint FROM profile_ai WHERE profile_id = ?1))`).run(profileId);
  }
  if (has('profiles')) target.prepare('DELETE FROM profiles WHERE id = ?').run(profileId);
  if (has('cv_files')) target.prepare('DELETE FROM cv_files WHERE profile_id = ?').run(profileId);
  if (has('cv_docs')) target.prepare('DELETE FROM cv_docs WHERE profile_id = ?').run(profileId);
  if (has('career')) target.prepare('DELETE FROM career WHERE profile_id = ?').run(profileId);
  if (has('profile_photos')) target.prepare('DELETE FROM profile_photos WHERE profile_id = ?').run(profileId);
  // The sealed key of the AI on the internet, the calls counted for the profile, and its leave to use the household's key
  if (has('profile_ai')) target.prepare('DELETE FROM profile_ai WHERE profile_id = ?').run(profileId);
  if (has('ai_usage')) target.prepare('DELETE FROM ai_usage WHERE profile_id = ?').run(profileId);
  if (has('household_ai_grants')) target.prepare('DELETE FROM household_ai_grants WHERE profile_id = ?').run(profileId);
}
