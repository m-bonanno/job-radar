import { db } from './connection.ts';

// A profile's photo (#337): a small square JPEG checked by ../photo.ts, given to the page as a data: address, so no
// route serves a file. A row of the database: its copies hold it and a deleted profile loses it at once (profiles.ts).

export function photoOf(profileId: string): string | null {
  const row = db.prepare('SELECT jpeg FROM profile_photos WHERE profile_id = ?').get(profileId) as { jpeg: Uint8Array } | undefined;
  return row ? `data:image/jpeg;base64,${Buffer.from(row.jpeg).toString('base64')}` : null;
}

export function savePhoto(profileId: string, jpeg: Uint8Array, now = new Date().toISOString()): void {
  db.prepare(
    `INSERT INTO profile_photos (profile_id, jpeg, updated_at) VALUES (?, ?, ?)
     ON CONFLICT (profile_id) DO UPDATE SET jpeg = excluded.jpeg, updated_at = excluded.updated_at`,
  ).run(profileId, jpeg, now);
}

export function dropPhoto(profileId: string): void {
  db.prepare('DELETE FROM profile_photos WHERE profile_id = ?').run(profileId);
}

/** The profile whose photo is the person's: the first one made. A later one can be a relative's */
export function firstProfileOf(userId: string): string | null {
  const row = db.prepare('SELECT id FROM profiles WHERE user_id = ? ORDER BY created_at, rowid LIMIT 1').get(userId) as { id: string } | undefined;
  return row?.id ?? null;
}
