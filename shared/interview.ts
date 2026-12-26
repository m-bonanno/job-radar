// «Preparati al colloquio» (#268): what to bring, worked out from what is already known (the profile's «Cosa hai»
// and what the posting asks), the same on the page and in the Telegram message. The questions are the profile's
// AI's (apps/server/src/interview.ts), what the contract must give is in pay.ts (contractLines). And when the next
// interview is (#377): its words, and the event for the person's own calendar.

import { haveIt, requirementInfo } from './requirements.ts';
import { companyText, displayTitle, parseHHMM } from './rules.ts';
import type { Asked, Interview, InterviewMode, Match, Requirement } from './types.ts';

/** What to bring to the interview: the papers everyone needs, then the licences and certificates the posting asks */
export function whatToBring(asked: readonly Asked[] | undefined, has: readonly Requirement[] | undefined): string[] {
  const papers = [
    'Il CV stampato, in due copie.',
    'Un documento d\'identità valido (carta d\'identità, passaporto o patente).',
    'Il codice fiscale (va bene la tessera sanitaria).',
    'Il permesso di soggiorno, se non hai la cittadinanza di un Paese dell\'Unione europea.',
  ];
  const papersAsked = (asked ?? [])
    .filter(({ id }) => requirementInfo(id).group !== 'disponibilita')
    .filter(({ id }) => !has || haveIt(id, has))
    .map(({ id, plus }) => `${requirementInfo(id).label}${has ? '' : ', se ce l\'hai'}: ${plus ? 'per questo lavoro è un di più' : 'serve per questo lavoro'}.`);
  return [...papers, ...papersAsked, 'Una penna e un foglio per gli appunti.'];
}

// ---- The next interview (#377) --------------------------------------------------------------------------------------

export const INTERVIEW_MODES: readonly InterviewMode[] = ['place', 'online', 'phone'];
export const INTERVIEW_MODE_LABEL: Record<InterviewMode, string> = { place: 'Di persona', online: 'Online', phone: 'Al telefono' };

/** An interview is reminded of from this hour of the day before, and these hours before it starts */
export const REMIND_EVE_HOUR = 18;
export const REMIND_HOURS_BEFORE = 2;

/** How long an interview is taken to last: its event in a calendar, and then the page asks how it went */
const INTERVIEW_MS = 60 * 60_000;
export const interviewOver = (i: Pick<Interview, 'at'>, now = Date.now()): boolean => now >= Date.parse(i.at) + INTERVIEW_MS;

/**
 * The interview an application has fixed, and whether it is still to come or its answer is («Com'è andato?»); null
 * without a day, once answered, and for a posting put back in its list
 */
export function interviewAhead(m: Pick<Match, 'userState' | 'application'>, now = Date.now()): { interview: Interview; over: boolean } | null {
  const app = m.application;
  if (m.userState !== 'applied' || app?.stage !== 'interview' || !app.interview || app.interview.waiting) return null;
  return { interview: app.interview, over: interviewOver(app.interview, now) };
}

/**
 * The notes of an application whose interview gives its place to `next` (null: to none): one already past stays there, in
 * a line. A later day is another interview, one before it is the same with its day put right
 */
export function notesWithPast(notes: string, old: Interview | null | undefined, next: Pick<Interview, 'at'> | null, now = Date.now()): string {
  if (!old || Date.parse(old.at) >= now || (next && next.at <= old.at)) return notes;
  return [notes, `Colloquio: ${dayAndTime(old)}, ${INTERVIEW_MODE_LABEL[old.mode].toLowerCase()}.`].filter(Boolean).join('\n');
}

type When = Pick<Interview, 'at' | 'zone'>;

/** «2026-12-09»: the day of a moment, in a time zone or in this device's */
export const dayIn = (ms: number, timeZone?: string): string =>
  new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(ms);

/** Calendar days from now to an interview, or to a moment by this device's clock: 0 today, 1 tomorrow, -1 yesterday */
export const daysAway = ({ at, zone }: { at: string; zone?: string }, now = Date.now()): number =>
  Math.round((Date.parse(dayIn(Date.parse(at), zone)) - Date.parse(dayIn(now, zone))) / 86_400_000);

/** «10:00» */
export const clockOf = ({ at, zone }: When): string =>
  new Date(at).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: zone });

/** «martedì 9 dicembre» */
export const longDay = ({ at, zone }: When): string =>
  new Date(at).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', timeZone: zone });

/** «martedì 9 dicembre alle 10:00» */
export const dayAndTime = (i: When): string => `${longDay(i)} alle ${clockOf(i)}`;

/** «oggi», «domani»; else null */
export const nearDay = (i: When, now = Date.now()): string | null => ['oggi', 'domani'][daysAway(i, now)] ?? null;

/** «mar 9 dic» */
export const shortDate = ({ at, zone }: When): string =>
  new Date(at).toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short', timeZone: zone });

/** «domani, martedì 9 dicembre, alle 10:00», «venerdì 12 dicembre alle 10:00» */
export function fullWhen(i: When, now = Date.now()): string {
  const near = nearDay(i, now);
  return near ? `${near}, ${longDay(i)}, alle ${clockOf(i)}` : dayAndTime(i);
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

/** «Com'è andato il colloquio di martedì 9 dicembre?» */
export const howItWent = (i: When): string => `Com'è andato il colloquio di ${longDay(i)}?`;

/** The workplace's address, when it is known: not the employer's branch nearest to the place the posting names, a guess */
export const knownWorkplace = (m: Pick<Match, 'workAddress' | 'workSource'>): string | null =>
  (m.workSource === 'branch' ? null : m.workAddress);

/** Where one in person is: its own address, else the workplace, else the posting's town */
export const interviewPlace = (m: Pick<Match, 'workAddress' | 'workSource' | 'location'>, i: Pick<Interview, 'where'>): string | null =>
  i.where || knownWorkplace(m) || m.location;

const LINKS = /https?:\/\/[^\s<>"]+/gi;

/**
 * The web address to open for a call: the first one in what was pasted, also without its «https://», but the help page
 * that opens a Teams invitation (aka.ms, also inside Outlook's own address) only if there is no other; null: only words
 */
export function callLink(where: string): string | null {
  const all = where.match(LINKS) ?? [];
  const found = all.find((link) => !/aka\.ms/i.test(link)) ?? all[0] ?? (/^[\w-]+(\.[\w-]+)+\/\S+$/.test(where) ? `https://${where}` : '');
  try {
    return new URL(found.replace(/[.,;:!?)\]»]+$/, '')).href;
  } catch {
    return null;
  }
}

/** The words pasted around a call's link («ID riunione: 123 Passcode: abc»); without a link, what was written */
export const callWords = (where: string): string =>
  (callLink(where) && !/\s/.test(where) ? '' : where.replace(LINKS, ' ').replace(/[\s<>]+/g, ' ').replace(/^[ :;,.-]+|[ :;,.-]+$/g, ''));

/** «Segretario/a · Atlas» */
export function whichJob(m: Pick<Match, 'title' | 'employer' | 'employerAbout' | 'publisher'>): string {
  const company = companyText(m, true);
  return `${displayTitle(m.title)}${company && ` · ${company}`}`;
}

type Dated = Pick<Match, 'jobId' | 'profileId' | 'title' | 'employer' | 'employerAbout' | 'publisher' | 'workAddress' | 'workSource' | 'location' | 'url'>;

/** The interview as a calendar keeps it */
const calendarEvent = (m: Dated, i: Interview) => ({
  title: `Colloquio: ${whichJob(m)}`,
  start: utc(Date.parse(i.at)),
  end: utc(Date.parse(i.at) + INTERVIEW_MS),
  where: (i.mode === 'place' ? interviewPlace(m, i) : i.where) ?? '',
  // A posting added by hand may have no web address
  notes: `${INTERVIEW_MODE_LABEL[i.mode]}.${/^https?:/.test(m.url) ? `\nAnnuncio: ${m.url}` : ''}`,
});

/** «20261209T090000Z», as both Google and an .ics file write a moment */
const utc = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, '');

/** Google Calendar with the interview already filled in, to be saved there by the person who opens it */
export function googleCalendarUrl(m: Dated, i: Interview): string {
  const e = calendarEvent(m, i);
  const q = new URLSearchParams({ action: 'TEMPLATE', text: e.title, dates: `${e.start}/${e.end}`, location: e.where, details: e.notes });
  return `https://calendar.google.com/calendar/render?${q}`.replaceAll('+', '%20');
}

/** A value of an .ics file: nothing in it can end the line or start a property (RFC 5545, 3.3.11) */
const icsText = (text: string) =>
  text.replace(/\r\n?/g, '\n').replace(/[\0-\x09\x0b-\x1f\x7f]/g, ' ').replace(/[\\;,]/g, '\\$&').replaceAll('\n', '\\n');

/** A line longer than 75 bytes goes on in the next one after a space, never in the middle of a character (3.1) */
function icsLine(line: string): string {
  const bytes = new TextEncoder();
  let out = '';
  let room = 75;
  for (const c of line) {
    const size = bytes.encode(c).length;
    if (size > room) {
      out += '\r\n ';
      room = 74;
    }
    out += c;
    room -= size;
  }
  return out;
}

/**
 * The interview as an .ics file, for Apple, Outlook and any other calendar, with an alert 2 hours before. The same UID
 * every time: opened again after the date moved, it replaces the event
 */
export function interviewIcs(m: Dated, i: Interview, now = Date.now()): string {
  const e = calendarEvent(m, i);
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Job Radar//IT', 'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${icsText(`${m.profileId}-${m.jobId}@job-radar`)}`,
    `DTSTAMP:${utc(now)}`, `SEQUENCE:${Math.floor(now / 60_000)}`,
    `DTSTART:${e.start}`, `DTEND:${e.end}`,
    `SUMMARY:${icsText(e.title)}`, ...(e.where ? [`LOCATION:${icsText(e.where)}`] : []), `DESCRIPTION:${icsText(e.notes)}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(e.title)}`, `TRIGGER:-PT${REMIND_HOURS_BEFORE}H`, 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ].map((line) => `${icsLine(line)}\r\n`).join('');
}
