import { localDay, weekInMonth } from '../time.ts';
import { db } from './connection.ts';

// The settings table: keys and switches set in the UI (../settings.ts), state that survives restarts, and two
// kinds of keys that need cleaning up, listed here so none is forgotten: marks kept per profile (removed with
// the profile) and counters kept per period (the past ones removed by the daily clean-up).

export function getSetting(key: string): string | undefined {
  return (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value;
}

export function setSetting(key: string, value: string): void {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
    .run(key, value);
}

/**
 * Marks kept per profile, as "<name>:<profile id>": since when alerts are on, the day the last daily summary was for
 * (one missed goes out the day after), the Monday of the last weekly one, the day of the last quiet-day line, when the
 * profile was told the radar stopped, and the pending link to a private chat with the bot (the hash of its code and when
 * it expires)
 */
const PROFILE_SETTINGS = ['notifyEnabledAt', 'digestSentOn', 'weekly', 'quietDay', 'stoppedTold', 'telegramLink'] as const;
export type ProfileSetting = (typeof PROFILE_SETTINGS)[number];

/** The key of a mark kept for a profile (only the names listed above: they are removed with the profile) */
export const profileKey = (name: ProfileSetting, profileId: string): string => `${name}:${profileId}`;

/** Every key a profile may have in settings */
export const profileKeys = (profileId: string): string[] => PROFILE_SETTINGS.map((name) => profileKey(name, profileId));

/**
 * Counters kept per period, as "<prefix><period>", in local time like the rest of the app. A period is written
 * so that it sorts like its date: the keys before the current one belong to periods that are over.
 */
const COUNTERS = {
  /** Brave searches this month ("2026-12") */
  braveMonth: { prefix: 'braveSearches:', period: (now: Date) => localDay(now).slice(0, 7) },
  /** Brave searches this week, by the day it started (a week across two months is two) */
  braveWeek: { prefix: 'braveSearchesWeek:', period: (now: Date) => weekInMonth(localDay(now)).start },
  /** Adzuna calls today ("2026-12-02") */
  adzunaDay: { prefix: 'adzuna:calls:', period: (now: Date) => localDay(now) },
  /** Of those, the ones that asked whether a saved posting is still listed (#240) */
  adzunaChecksDay: { prefix: 'adzuna:checks:', period: (now: Date) => localDay(now) },
} as const;
export type Counter = keyof typeof COUNTERS;

/** The key of a counter for the period `now` falls in */
export const counterKey = (name: Counter, now = new Date()): string => `${COUNTERS[name].prefix}${COUNTERS[name].period(now)}`;

/** Remove the counters of the periods that are over; returns how many keys went */
export function pruneCounters(now = new Date()): number {
  const remove = db.prepare('DELETE FROM settings WHERE substr(key, 1, ?) = ? AND key < ?');
  let removed = 0;
  for (const name of Object.keys(COUNTERS) as Counter[]) {
    const { prefix } = COUNTERS[name];
    removed += Number(remove.run(prefix.length, prefix, counterKey(name, now)).changes);
  }
  return removed;
}

/**
 * Throws on a full disk: a small write before what could not be written down once done, and would be done again every
 * 5 minutes (a Telegram message, a question to an AI on the internet, the judging of a posting)
 */
export const checkRoom = (): void => setSetting('roomAt', new Date().toISOString());
