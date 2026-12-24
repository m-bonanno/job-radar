import { NOTIFICATION_MAX_DAYS, NOTIFICATION_READ_DAYS, NOTIFICATIONS_SHOWN } from '../../../../shared/notifications.ts';
import type { AppNotification, NotificationKind, NotificationList } from '../../../../shared/types.ts';
import { db } from './connection.ts';
import { WAITING } from './matches.ts';

// The bell's rows (#262; the table `notifications`). Who sees which: a person their profiles' rows, and whoever
// manages Job Radar the rows of no profile too (updates, problems). Read once for everyone who sees the row: in a
// household each profile is one person's, and the rows of no profile are the admins'.

interface Row {
  id: number; profile_id: string | null; kind: NotificationKind; text: string; target: string | null;
  updated_at: string; read_at: string | null; ended_at: string | null;
}

/** Which rows a person sees: `profiles` null is every profile (nobody signed in); `manage` adds the rows of none */
export interface Audience {
  profiles: readonly string[] | null;
  manage: boolean;
}

function where(a: Audience): { sql: string; args: string[] } {
  const parts: string[] = [];
  const args: string[] = [];
  if (a.profiles === null) parts.push('profile_id IS NOT NULL');
  else if (a.profiles.length) {
    parts.push(`profile_id IN (${a.profiles.map(() => '?').join(', ')})`);
    args.push(...a.profiles);
  }
  if (a.manage) parts.push('profile_id IS NULL');
  return { sql: parts.length ? `(${parts.join(' OR ')})` : '0', args };
}

const view = (r: Row): AppNotification => ({
  id: r.id, kind: r.kind, profileId: r.profile_id, text: r.text,
  jobId: r.kind === 'follow-up' || r.kind === 'interview' ? r.target : null,
  at: r.updated_at, read: r.read_at !== null, ended: r.ended_at !== null,
});

/** The rows a person sees, newest first, and how many of them are unread */
export function listNotifications(a: Audience): NotificationList {
  const w = where(a);
  const items = (db.prepare(
    `SELECT id, profile_id, kind, text, target, updated_at, read_at, ended_at FROM notifications
     WHERE ${w.sql} ORDER BY updated_at DESC, id DESC LIMIT ?`,
  ).all(...w.args, NOTIFICATIONS_SHOWN) as unknown as Row[]).map(view);
  const { n } = db.prepare(`SELECT COUNT(*) AS n FROM notifications WHERE ${w.sql} AND read_at IS NULL`).get(...w.args) as { n: number };
  return { items, unread: n };
}

/** Marks as read the rows given (only those the person sees), or all the person sees */
export function readNotifications(a: Audience, ids: readonly number[] | undefined, at = new Date().toISOString()): number {
  const w = where(a);
  const only = ids ? ` AND id IN (${ids.map(() => '?').join(', ') || 'NULL'})` : '';
  const r = db.prepare(`UPDATE notifications SET read_at = ? WHERE ${w.sql} AND read_at IS NULL${only}`)
    .run(at, ...w.args, ...(ids ?? []));
  return Number(r.changes);
}

/** A new row, unless one with the same key is there already: whether it was added */
export function addNotification(n: {
  profileId: string | null; kind: NotificationKind; key: string; text: string; target?: string | null; at: string;
}): boolean {
  const r = db.prepare(
    `INSERT OR IGNORE INTO notifications (profile_id, kind, key, text, target, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(n.profileId, n.kind, n.key, n.text, n.target ?? null, n.at, n.at);
  return Number(r.changes) > 0;
}

/**
 * One more posting for the profile's «annunci nuovi» row: the unread one grows (its words from `text(count)`), else a
 * new one starts. Returns the count now
 */
export function countPosting(profileId: string, text: (count: number) => string, at: string): number {
  const open = db.prepare(
    `SELECT id, count FROM notifications WHERE profile_id = ? AND kind = 'postings' AND read_at IS NULL ORDER BY id DESC LIMIT 1`,
  ).get(profileId) as { id: number; count: number } | undefined;
  if (open) {
    const count = open.count + 1;
    db.prepare('UPDATE notifications SET count = ?, text = ?, updated_at = ? WHERE id = ?').run(count, text(count), at, open.id);
    return count;
  }
  addNotification({ profileId, kind: 'postings', key: `postings:${at}`, text: text(1), at });
  return 1;
}

/** A posting counted in an «annunci nuovi» row: whether it was not counted before (a rescore doesn't count it again) */
export function markBelled(jobId: string, profileId: string, at: string): boolean {
  const r = db.prepare('UPDATE matches SET bell_at = ? WHERE job_id = ? AND profile_id = ? AND bell_at IS NULL').run(at, jobId, profileId);
  return Number(r.changes) > 0;
}

/** The problems told and not over yet, by the problem's key */
export function openProblems(): Map<string, number> {
  const rows = db.prepare(
    "SELECT id, target FROM notifications WHERE profile_id IS NULL AND kind = 'problem' AND ended_at IS NULL",
  ).all() as { id: number; target: string }[];
  return new Map(rows.map((r) => [r.target, r.id]));
}

/** A problem that ended after `since` has come back: its row is open again (whether there was one) */
export function reopenProblem(key: string, since: string): boolean {
  const r = db.prepare(
    `UPDATE notifications SET ended_at = NULL
     WHERE id = (SELECT id FROM notifications WHERE profile_id IS NULL AND kind = 'problem' AND target = ? AND ended_at > ?
                 ORDER BY id DESC LIMIT 1)`,
  ).run(key, since);
  return Number(r.changes) > 0;
}

/** A problem is over: its row says so («risolto») */
export function endNotification(id: number, at: string): void {
  db.prepare('UPDATE notifications SET ended_at = ? WHERE id = ?').run(at, id);
}

/** What was said of a posting's interview, gone, but for the row of that key: whether there was anything */
export function removeInterviewRows(jobId: string, profileId: string, keep: string | null = null): boolean {
  const r = db.prepare("DELETE FROM notifications WHERE profile_id = ? AND kind = 'interview' AND target = ? AND key IS NOT ?").run(profileId, jobId, keep);
  return Number(r.changes) > 0;
}

/** The applications due a follow-up, as the bell needs them: when the last reminder went, if any */
export function followUpsForBell(profileId: string, before: string, now: string): { jobId: string; remindedAt: string | null }[] {
  return (db.prepare(
    `SELECT job_id, app_reminded_at FROM matches
     WHERE profile_id = ? AND ${WAITING}
       AND ((app_reminded_at IS NULL AND applied_at < ?) OR (app_remind_after IS NOT NULL AND app_remind_after < ?))
     ORDER BY applied_at LIMIT 5`,
  ).all(profileId, before, now) as { job_id: string; app_reminded_at: string | null }[])
    .map((r) => ({ jobId: r.job_id, remindedAt: r.app_reminded_at }));
}

/** The rows read long ago (not a problem still going on), and every row past the longest time: how many went */
export function pruneNotifications(now = Date.now()): number {
  const day = 86_400_000;
  const r = db.prepare(
    `DELETE FROM notifications
     WHERE (read_at < ? AND NOT (kind = 'problem' AND ended_at IS NULL)) OR updated_at < ?`,
  )
    .run(new Date(now - NOTIFICATION_READ_DAYS * day).toISOString(), new Date(now - NOTIFICATION_MAX_DAYS * day).toISOString());
  return Number(r.changes);
}
