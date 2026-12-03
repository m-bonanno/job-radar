import type { Person, PersonDetail, UserRole } from '../../../../shared/types.ts';
import { db } from './connection.ts';

// The people of the household and their sessions (AUTH_MODE=household: auth.ts), and whose each profile is. A PIN
// is kept only as its argon2id hash, a session only as the SHA-256 of its token: neither can be read back.

interface UserRow {
  id: string;
  name: string;
  pin_hash: string | null;
  role: UserRole;
}

const toPerson = (r: UserRow): Person => ({ id: r.id, name: r.name, role: r.role, hasPin: r.pin_hash !== null });

/** Everyone, admins first, then by name */
export function people(): Person[] {
  const rows = db.prepare("SELECT * FROM users ORDER BY role = 'admin' DESC, name COLLATE NOCASE, created_at").all() as unknown as UserRow[];
  return rows.map(toPerson);
}

/** Everyone with the profiles that are theirs (for «Persone») */
export function peopleWithProfiles(): PersonDetail[] {
  const owned = db.prepare('SELECT id, user_id FROM profiles WHERE user_id IS NOT NULL ORDER BY created_at').all() as { id: string; user_id: string }[];
  return people().map((p) => ({ ...p, profileIds: owned.filter((o) => o.user_id === p.id).map((o) => o.id) }));
}

export function person(id: string): Person | undefined {
  const r = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
  return r && toPerson(r);
}

/** The PIN's hash to check a sign-in against (undefined: no such person; null: no PIN) */
export function pinHashOf(id: string): string | null | undefined {
  return (db.prepare('SELECT pin_hash FROM users WHERE id = ?').get(id) as { pin_hash: string | null } | undefined)?.pin_hash;
}

/** Someone else already has this name (as «Chi sei?» shows them, case aside): two would look the same there */
export function nameTaken(name: string, exceptId?: string): boolean {
  const key = name.toLocaleLowerCase('it');
  return people().some((p) => p.id !== exceptId && p.name.toLocaleLowerCase('it') === key);
}

export const peopleCount = () => (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
const adminCount = () => (db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get() as { n: number }).n;

export function addPerson(id: string, name: string, role: UserRole, pinHash: string | null, now = new Date().toISOString()): Person {
  db.prepare('INSERT INTO users (id, name, pin_hash, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, name, pinHash, role, now, now);
  return person(id)!;
}

/** Change a person's name, role or PIN hash (undefined: unchanged); false when the last admin would be lost */
export function updatePerson(id: string, change: { name?: string; role?: UserRole; pinHash?: string | null }): boolean {
  const before = person(id);
  if (!before) return false;
  if (change.role === 'member' && before.role === 'admin' && adminCount() <= 1) return false;
  db.prepare(
    `UPDATE users SET name = COALESCE(?, name), role = COALESCE(?, role),
       pin_hash = CASE WHEN ? THEN ? ELSE pin_hash END, updated_at = ? WHERE id = ?`,
  ).run(change.name ?? null, change.role ?? null, change.pinHash !== undefined ? 1 : 0, change.pinHash ?? null, new Date().toISOString(), id);
  return true;
}

/**
 * Remove a person: their sessions go, their profiles are left without an owner (the admins see them). False when
 * they are the last admin (someone must be able to manage Job Radar).
 */
export function removePerson(id: string): boolean {
  const p = person(id);
  if (!p || (p.role === 'admin' && adminCount() <= 1)) return false;
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  return true;
}

// ---- whose each profile is ---------------------------------------------------------------------------

/**
 * Whose a profile is: a person's id, null when nobody's (made before sign-in, or its person was removed), undefined
 * when there is no such profile
 */
export function ownerOf(profileId: string): string | null | undefined {
  const row = db.prepare('SELECT user_id FROM profiles WHERE id = ?').get(profileId) as { user_id: string | null } | undefined;
  return row ? row.user_id : undefined;
}

/** The profiles a signed-in person sees: their own, and nobody's too for an admin */
export function visibleProfileIds(person: Person): Set<string> {
  const rows = db.prepare('SELECT id FROM profiles WHERE user_id = ? OR (user_id IS NULL AND ?)').all(person.id, person.role === 'admin' ? 1 : 0) as { id: string }[];
  return new Set(rows.map((r) => r.id));
}

/** Give a profile to a person (null: to nobody); false when the profile or the person doesn't exist */
export function setOwner(profileId: string, userId: string | null): boolean {
  if (userId !== null && !person(userId)) return false;
  return Number(db.prepare('UPDATE profiles SET user_id = ? WHERE id = ?').run(userId, profileId).changes) > 0;
}

/** Every profile without an owner becomes this person's (the first person created gets the ones that exist) */
export function adoptOrphanProfiles(userId: string): number {
  return Number(db.prepare('UPDATE profiles SET user_id = ? WHERE user_id IS NULL').run(userId).changes);
}

// ---- sessions ---------------------------------------------------------------------------------------

export function addSession(tokenHash: string, userId: string, expiresAt: string, now = new Date().toISOString()): void {
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, renewed_at) VALUES (?, ?, ?, ?, ?)')
    .run(tokenHash, userId, now, expiresAt, now);
}

/** The person of a session that hasn't expired, and when it was last renewed */
export function sessionOf(tokenHash: string, now = new Date().toISOString()): { person: Person; renewedAt: string } | undefined {
  const r = db.prepare(
    `SELECT u.*, s.renewed_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?`,
  ).get(tokenHash, now) as (UserRow & { renewed_at: string }) | undefined;
  return r && { person: toPerson(r), renewedAt: r.renewed_at };
}

/** A session in use lasts longer */
export function renewSession(tokenHash: string, expiresAt: string, now = new Date().toISOString()): void {
  db.prepare('UPDATE sessions SET expires_at = ?, renewed_at = ? WHERE token_hash = ?').run(expiresAt, now, tokenHash);
}

export function endSession(tokenHash: string): void {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

/** Sign a person out everywhere (their PIN changed, or an admin took it away), except the session `keep` */
export function endSessionsOf(userId: string, keep?: string): void {
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash IS NOT ?').run(userId, keep ?? null);
}

/** The daily clean-up: sessions that expired */
export function pruneSessions(now = new Date().toISOString()): number {
  return Number(db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now).changes);
}
