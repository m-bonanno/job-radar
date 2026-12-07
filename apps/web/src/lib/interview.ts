// «Preparati al colloquio» (#268): the interview's day and time as the person enters them, in words for the page and
// the Telegram message, and as the day and hours «Come arrivare» asks the timetable for. No DOM here.

import type { Profile, TransitDay } from '../../../../shared/types.ts';

/** Arrive this many minutes before the interview */
export const EARLY_MIN = 10;

const ok = (date: string, time: string) => /^\d{4}-\d\d-\d\d$/.test(date) && /^\d\d:\d\d$/.test(time);
const dayOf = (date: string) => new Date(`${date}T12:00:00`);

/** «martedì 9 dicembre alle 10:00»; empty until both are entered */
export function whenText(date: string, time: string): string {
  if (!ok(date, time)) return '';
  const day = dayOf(date).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
  return `${day} alle ${time}`;
}

const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/**
 * What «Come arrivare» asks for: the timetable of that day (Monday to Friday by the profile's school or holiday
 * period), arriving {@link EARLY_MIN} minutes early, for an hour; null until the day and time are entered, or for a
 * time too early to arrive before
 */
export function tripAsk(date: string, time: string, profile: Pick<Profile, 'commute'>): { day: TransitDay; start: string; end: string } | null {
  if (!ok(date, time)) return null;
  const start = minutes(time) - EARLY_MIN;
  if (start < 0 || minutes(time) + 60 >= 24 * 60) return null;
  const weekday = dayOf(date).getDay();
  const day: TransitDay = weekday === 6 ? 'saturday' : weekday === 0 ? 'sunday'
    : profile.commute?.day === 'weekday-holiday' ? 'weekday-holiday' : 'weekday-school';
  return { day, start: hhmm(start), end: hhmm(minutes(time) + 60) };
}
