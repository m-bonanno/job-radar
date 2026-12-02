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

/** "01/12/2026", in local time */
export const localDate = (ms: number | Date | string): string =>
  new Date(ms).toLocaleDateString('it-IT', { timeZone: TIME_ZONE });

/** Midnight of today (local time of this process, set by TZ) */
export function localMidnight(now = new Date()): Date {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d;
}
