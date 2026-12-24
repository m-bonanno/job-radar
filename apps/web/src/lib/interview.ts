// The next interview on the page (#377): its words on a card, which reminders are still to come, and the day and hours
// «Come arrivare» asks the timetable for. What the server says too is in shared/interview.ts. No DOM here.

import { clockOf, dayIn, daysAway, nearDay, REMIND_EVE_HOUR, REMIND_HOURS_BEFORE } from '../../../../shared/interview.ts';
import { parseHHMM } from '../../../../shared/rules.ts';
import type { Interview, InterviewMode, Profile, TransitDay } from '../../../../shared/types.ts';

type When = Pick<Interview, 'at' | 'zone'>;

/** Arrive this many minutes before the interview */
export const EARLY_MIN = 10;

/** «domani alle 10:00», «mar 9 dic alle 10:00», for a card */
export const shortWhen = (i: When, now = Date.now()): string =>
  `${nearDay(i, now) ?? new Date(i.at).toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short', timeZone: i.zone })} alle ${clockOf(i)}`;

/** «oggi», «ieri», «8 giorni fa», counting the days as a calendar does */
export function daysAgo(i: When, now = Date.now()): string {
  const days = -daysAway(i, now);
  return days <= 0 ? 'oggi' : days === 1 ? 'ieri' : `${days} giorni fa`;
}

/** The reminders (applications.ts, interviewDue) in words: both, for one with no day yet */
export const REMINDERS = ['la sera prima', `${REMIND_HOURS_BEFORE} ore prima`] as const;

/** The ones still to come: «la sera prima e 2 ore prima», «2 ore prima»; '' none */
export function remindersLeft(i: When, now = Date.now()): string {
  const days = daysAway(i, now);
  const eve = days > 1 || (days === 1 && parseHHMM(clockOf({ at: new Date(now).toISOString(), zone: i.zone }))! < REMIND_EVE_HOUR * 60);
  const soon = Date.parse(i.at) - now > REMIND_HOURS_BEFORE * 60 * 60_000;
  return [eve && REMINDERS[0], soon && REMINDERS[1]].filter(Boolean).join(' e ');
}

/** What is typed in the form of an interview */
export interface TypedInterview {
  day: string; time: string; mode: InterviewMode;
  // Each way keeps its own: an address is never a call's link
  place: string; online: string; phone: string;
}

/** Whether what is typed can be saved: not without a day and a time */
export const canSave = (typed?: Pick<TypedInterview, 'day' | 'time'>): boolean => Boolean(typed?.day && typed.time);

/**
 * The notes to save: what was typed, and after it what the server added (a past interview) since «Modifica la nota» was
 * pressed, when they were `before`
 */
export function notesToSave(typed: string, before: string, now: string): string {
  const added = now.startsWith(before) ? now.slice(before.length).trim() : '';
  return [typed.trim(), added].filter(Boolean).join('\n');
}

/**
 * What «Come arrivare» asks for: the timetable of that day (Monday to Friday by the profile's school or holiday
 * period), arriving {@link EARLY_MIN} minutes early, for an hour; null for a time too early to arrive before
 */
export function tripAsk(i: When, profile: Pick<Profile, 'commute'>): { day: TransitDay; start: string; end: string } | null {
  const minutes = parseHHMM(clockOf(i))!;
  const start = minutes - EARLY_MIN;
  if (start < 0 || minutes + 60 >= 24 * 60) return null;
  const hhmm = (m: number) => [Math.floor(m / 60), m % 60].map((n) => String(n).padStart(2, '0')).join(':');
  const weekday = new Date(dayIn(Date.parse(i.at), i.zone)).getUTCDay();
  const day: TransitDay = weekday === 6 ? 'saturday' : weekday === 0 ? 'sunday'
    : profile.commute?.day === 'weekday-holiday' ? 'weekday-holiday' : 'weekday-school';
  return { day, start: hhmm(start), end: hhmm(minutes + 60) };
}
