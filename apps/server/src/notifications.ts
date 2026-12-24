import { dayAndTime, howItWent, interviewAhead, whichJob } from '../../../shared/interview.ts';
import { followUpText, postingsText, updateText } from '../../../shared/notifications.ts';
import { DEFAULT_FOLLOW_UP_DAYS, daysSince, displayTitle, employerLabel, TRUST_MIN, waitingSince } from '../../../shared/rules.ts';
import type { Interview, Match } from '../../../shared/types.ts';
import {
  addNotification, countPosting, endNotification, followUpsForBell, getMatch, getSetting, markBelled, markReminded, openProblems,
  pruneNotifications, removeInterviewRows, reopenProblem, setSetting, type InterviewNews,
} from './db.ts';
import { broadcast } from './events.ts';
import { telegramReady } from './telegram.ts';
import type { Profile } from './types.ts';
import { updateStatus } from './updates.ts';

// The bell in the header (#262): what Job Radar tells inside the app, whether Telegram is on or not. The rows are
// written here as things happen (db/notifications.ts keeps them): a posting scored above the profile's alert score,
// an application due a follow-up, an interview coming or just past, a newer version, a problem starting (and its end).
// Nothing leaves the computer.

const DAY = 86_400_000;
/** A posting first seen longer ago than this is no news, even when it is scored only now (a rescore, a long queue) */
const NEW_FOR_MS = 2 * DAY;
/** A problem that comes back within this time after it ended is the same one again, not a new row */
const SAME_PROBLEM_MS = 60 * 60_000;

/** Would the bell count this posting: scored from the profile's alert score, new, believable, recent (as alerts are) */
export function bellWanted(m: Match | undefined, profile: Profile, now = Date.now()): m is Match {
  if (!m || m.source === 'manual' || m.status !== 'scored' || m.score === null || m.userState !== 'new') return false;
  if (m.score < profile.notify.minScore) return false;
  if (m.trust !== null && m.trust < TRUST_MIN) return false;
  if (now - Date.parse(m.firstSeenAt) > NEW_FOR_MS) return false;
  return !(m.postedAt && now - Date.parse(m.postedAt) > 4 * DAY);
}

/** A posting was just scored: counted in the profile's «annunci nuovi» row when the bell wants it, once */
export function notePosting(jobId: string, profile: Profile, now = new Date()): boolean {
  const m = getMatch(jobId, profile.id);
  if (!bellWanted(m, profile, now.getTime())) return false;
  const at = now.toISOString();
  if (!markBelled(jobId, profile.id, at)) return false;
  countPosting(profile.id, (n) => postingsText(n, profile.notify.minScore), at);
  broadcast('notifications', { profileId: profile.id });
  return true;
}

/**
 * The applications due a follow-up, one row each time a reminder is due. Called before Telegram's reminder
 * (applications.ts), which marks it sent; without Telegram the bell is the reminder and marks it itself, so
 * «Ricordamelo più avanti» brings a new one
 */
export function noteFollowUps(profile: Profile, now = new Date()): number {
  const days = profile.notify.followUpDays ?? DEFAULT_FOLLOW_UP_DAYS;
  if (days <= 0) return 0;
  const telegram = profile.notify.telegram && telegramReady(profile);
  const at = now.toISOString();
  let added = 0;
  for (const due of followUpsForBell(profile.id, new Date(now.getTime() - days * DAY).toISOString(), at)) {
    const m = getMatch(due.jobId, profile.id);
    const since = waitingSince(m?.application ?? null);
    if (!m || !since) continue;
    const text = followUpText(daysSince(since, now.getTime()), displayTitle(m.title), m.employer || m.publisher ? employerLabel(m) : null,
      m.application!.stage === 'interview');
    if (addNotification({ profileId: profile.id, kind: 'follow-up', key: `follow-up:${due.jobId}:${due.remindedAt ?? 'first'}`, text, target: due.jobId, at })) {
      added++;
    }
    if (!telegram) markReminded(due.jobId, profile.id);
  }
  if (added) broadcast('notifications', { profileId: profile.id });
  return added;
}

/**
 * A reminder of an interview (applications.ts, interviewDue), in the place of the one before: one row per posting. Its
 * day in full, without «domani»: it may be read later
 */
export function noteInterview(m: Match, i: Interview, news: InterviewNews, now = new Date()): void {
  const text = `${news === 'after' ? howItWent(i) : `Colloquio ${dayAndTime(i)}:`} ${whichJob(m)}`;
  const key = `interview:${m.jobId}:${i.at}:${news}`;
  if (!addNotification({ profileId: m.profileId, kind: 'interview', key, text, target: m.jobId, at: now.toISOString() })) return;
  removeInterviewRows(m.jobId, m.profileId, key);
  broadcast('notifications', { profileId: m.profileId });
}

/** The reminders of an interview whose day changed go from the bell */
export function forgetInterview(jobId: string, profileId: string): void {
  if (removeInterviewRows(jobId, profileId)) broadcast('notifications', { profileId });
}

/** And those of one answered, or whose application moved on (`m`: as it is now) */
export function forgetAnswered(m: Match | undefined): void {
  if (m && !interviewAhead(m)) forgetInterview(m.jobId, m.profileId);
}

/** The last version the bell told about: its row may go (read long ago) while that version is still the newest */
const TOLD_UPDATE = 'bell:update';

/** A newer version than this one: one row per version, for whoever manages Job Radar */
export function noteUpdate(now = new Date()): boolean {
  const status = updateStatus();
  if (!status.enabled || !status.newer || !status.latest) return false;
  const v = status.latest.version;
  if (getSetting(TOLD_UPDATE) === v) return false;
  setSetting(TOLD_UPDATE, v);
  return addNotification({ profileId: null, kind: 'update', key: `update:${v}`, text: updateText(v), at: now.toISOString() });
}

/**
 * The problems of «Stato» now (health.ts currentProblems): a row when one starts, its end when it goes. One that
 * comes back within the hour is the same row again. Returns whether anything changed
 */
export function noteProblems(problems: readonly { key: string; text: string }[], now = new Date()): boolean {
  const at = now.toISOString();
  const open = openProblems();
  const active = new Set(problems.map((p) => p.key));
  let changed = false;
  for (const [key, id] of open) {
    if (!active.has(key)) {
      endNotification(id, at);
      changed = true;
    }
  }
  for (const p of problems) {
    if (open.has(p.key)) continue;
    if (reopenProblem(p.key, new Date(now.getTime() - SAME_PROBLEM_MS).toISOString())) {
      changed = true;
      continue;
    }
    changed = addNotification({ profileId: null, kind: 'problem', key: `problem:${p.key}:${at}`, text: p.text, target: p.key, at }) || changed;
  }
  return changed;
}

/** The health loop's round (every 15 minutes): problems, a new version, follow-ups, and the old rows go */
export function tickNotifications(problems: readonly { key: string; text: string }[], profiles: readonly Profile[], now = new Date()): void {
  const changed = [noteProblems(problems, now), noteUpdate(now), pruneNotifications(now.getTime()) > 0].some(Boolean);
  for (const profile of profiles) noteFollowUps(profile, now);
  if (changed) broadcast('notifications', {});
}
