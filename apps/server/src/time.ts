// Local time for everything the user reads or schedules (daily summary hour, reminder window, "in pausa
// fino alle…", CSV dates). The server may run in UTC (Docker): the zone comes from TZ, else Europe/Rome.

export const TIME_ZONE = process.env.TZ?.trim() || 'Europe/Rome';

const parts = (d: Date) => {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(d);
  const get = (type: string) => p.find((x) => x.type === type)?.value ?? '';
  return { day: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) };
};

/** "2026-12-01", in local time */
export const localDay = (d: Date): string => parts(d).day;

/** 0–23, in local time */
export const localHour = (d: Date): number => parts(d).hour;

/** "14:05", in local time */
export const localTime = (ms: number | Date): string =>
  new Date(ms).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: TIME_ZONE });

/** "oggi alle 09:05", "ieri alle 18:30", "lunedì 30 novembre alle 18:30": a moment up to `now`, in local time */
export function localWhen(ms: number, now: number = Date.now()): string {
  const day = localDay(new Date(ms));
  const at = `alle ${localTime(ms)}`;
  if (day === localDay(new Date(now))) return `oggi ${at}`;
  if (day === localDay(new Date(now - 86_400_000))) return `ieri ${at}`;
  return `${new Date(ms).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', timeZone: TIME_ZONE })} ${at}`;
}

/** "01/12/2026", in local time */
export const localDate = (ms: number | Date | string): string =>
  new Date(ms).toLocaleDateString('it-IT', { timeZone: TIME_ZONE });

/** Midnight of today (local time of this process, set by TZ) */
export function localMidnight(now = new Date()): Date {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d;
}

/** Days left in the month of a local day, that day included ("2026-12-02" → 30) */
export function daysLeftInMonth(day: string): number {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return last - d + 1;
}

const ymd = (day: string) => day.split('-').map(Number) as [number, number, number];
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * The week of a local day for a monthly allowance: from Monday (or the 1st, when the week began in the month
 * before) to Sunday (or the last day of the month). Its first day and how many days it has.
 */
export function weekInMonth(day: string): { start: string; days: number } {
  const [y, m, d] = ymd(day);
  const at = Date.UTC(y, m - 1, d);
  const sinceMonday = (new Date(at).getUTCDay() + 6) % 7;
  const start = Math.max(at - sinceMonday * 86_400_000, Date.UTC(y, m - 1, 1));
  const end = Math.min(at + (6 - sinceMonday) * 86_400_000, Date.UTC(y, m, 0));
  return { start: iso(start), days: Math.round((end - start) / 86_400_000) + 1 };
}

/** The day `days` after a local day, or before it ("2026-12-31", 1 → "2027-01-01") */
export function dayPlus(day: string, days: number): string {
  const [y, m, d] = ymd(day);
  return iso(Date.UTC(y, m - 1, d + days));
}
export const nextDay = (day: string): string => dayPlus(day, 1);
/** The Monday of a local day's week ("2026-12-06", a Sunday → "2026-11-30") */
export const mondayOf = (day: string): string => dayPlus(day, -((new Date(day).getUTCDay() + 6) % 7));

/** How far TIME_ZONE's wall clock is ahead of UTC at a moment, in ms (+1 h in Italian winter, +2 h in summer) */
function zoneOffset(ms: number): number {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(ms));
  const get = (type: string) => Number(p.find((x) => x.type === type)?.value);
  return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')) - ms;
}

/** The moment the clock of TIME_ZONE shows an hour on a local day, whatever the zone of this process */
export function localAt(day: string, hour: number, minute = 0): Date {
  const [y, m, d] = ymd(day);
  const wall = Date.UTC(y, m - 1, d, hour, minute);
  // Twice: the offset at the first guess can differ from the one at that hour on a daylight-saving day
  const first = wall - zoneOffset(wall);
  return new Date(wall - zoneOffset(first));
}

/** The moment a local day begins: its midnight */
export const dayStart = (day: string): Date => localAt(day, 0);

/** When a weekly share starts again: the midnight after the last day of the week of `day` (see weekInMonth) */
export function weekResetAt(day: string): Date {
  const week = weekInMonth(day);
  const [y, m, d] = ymd(week.start);
  return dayStart(iso(Date.UTC(y, m - 1, d + week.days)));
}

/**
 * This week's share of a monthly allowance: what was left of it when the week began, spread over the month's
 * days left, times the week's days (rounded up). A quiet week leaves more for the next ones.
 */
export function weeklyShare(monthly: number, usedBeforeWeek: number, day: string): number {
  const week = weekInMonth(day);
  return Math.max(0, Math.ceil(((monthly - usedBeforeWeek) * week.days) / daysLeftInMonth(week.start)));
}
