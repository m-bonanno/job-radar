import { INTERVIEW_MODES, notesWithPast, REMIND_EVE_HOUR, REMIND_HOURS_BEFORE } from '../../../shared/interview.ts';
import { APP_STAGES, DEFAULT_FOLLOW_UP_DAYS, daysSince, displayTitle, employerLabel, parseHHMM, waitingSince } from '../../../shared/rules.ts';
import type { AppStage, Application, InterviewMode } from '../../../shared/types.ts';
import {
  followUpsDue, getMatch, interviewsToTell, markInterviewTold, markReminded, setNextInterview, type InterviewInput, type InterviewNews,
  type StoredInterview,
} from './db.ts';
import { interviewReminder } from './interview.ts';
import { log } from './log.ts';
import { forgetInterview, noteFollowUps, noteInterview } from './notifications.ts';
import { dayPlus, localAt, localDay, localHour } from './time.ts';
import { followUpKeyboard, interviewKeyboard } from './messages.ts';
import { buttonRef } from './refs.ts';
import { chatOf, esc, link, sendTelegram, telegramReady } from './telegram.ts';
import type { Profile } from './types.ts';

// Applications: the user marks a job as applied, then keeps its stage and notes up to date. When one
// waits for an answer longer than the profile's follow-up days, the UI suggests following it up and,
// with Telegram alerts on, one reminder goes to the channel (daytime only). An interview with a day and time (#377)
// is reminded of the evening before and two hours before, and the day after comes the question how it went.

/** The application with the date, stage or notes sent by the UI, checked; or an Italian error message */
export function applicationUpdate(app: Application, body: unknown): Pick<Application, 'at' | 'stage' | 'notes'> | string {
  if (typeof body !== 'object' || body === null) return 'Dati non validi';
  const b: Record<string, unknown> = { ...app, ...body };
  const at = typeof b.at === 'string' ? Date.parse(b.at) : NaN;
  if (!Number.isFinite(at) || at > Date.now() + 86_400_000 || at < Date.parse('2000-01-01')) return 'Data non valida';
  if (!APP_STAGES.includes(b.stage as AppStage)) return 'Stato non valido';
  const notes = typeof b.notes === 'string' ? b.notes.trim() : '';
  if (notes.length > NOTES_MAX) return 'Note troppo lunghe (massimo 4000 caratteri)';
  return { at: new Date(at).toISOString(), stage: b.stage as AppStage, notes };
}

const NOTES_MAX = 4000;
/** Long enough for a whole invitation to a video call, its links made longer by Outlook */
const WHERE_MAX = 2000;

/** «2026-12-09T10:00» by our clock, whatever the browser's: the moment; null if there is no such day or time */
function typedMoment(typed: unknown): Date | null {
  const [day, time] = typeof typed === 'string' ? typed.split('T') : [];
  const minutes = parseHHMM(time);
  if (!day || !/^\d{4}-\d\d-\d\d$/.test(day) || minutes === undefined) return null;
  const at = localAt(day, 0, minutes);
  return localDay(at) === day ? at : null;
}

/** The day, time and place of an interview sent by the UI, checked (null: `at` empty, none any more); or an Italian error message */
export function interviewInput(body: unknown, now = Date.now()): InterviewInput | null | string {
  if (typeof body !== 'object' || body === null) return 'Dati non validi';
  const b = body as Record<string, unknown>;
  if (b.at === '') return null;
  const at = typedMoment(b.at);
  const days = at ? (at.getTime() - now) / 86_400_000 : NaN;
  if (!at || days > 366) return 'Scrivi giorno e ora del colloquio, entro un anno da oggi';
  // In December one easily writes January of the year that ends
  if (days < -31) return "Questo giorno è passato da più di un mese: controlla l'anno";
  if (!INTERVIEW_MODES.includes(b.mode as InterviewMode)) return 'Scegli come si fa il colloquio';
  // One line, without what could pass for something else in a message or a file, or cut a link in two
  const where = typeof b.where === 'string' ? b.where.replace(/\p{Cf}+/gu, '').replace(/[\p{Cc}\s]+/gu, ' ').trim() : '';
  if (where.length > WHERE_MAX) return `Testo troppo lungo (massimo ${WHERE_MAX} caratteri): lascia solo l'indirizzo o il link`;
  return { at: at.toISOString(), mode: b.mode as InterviewMode, where: b.mode === 'phone' ? '' : where };
}

/**
 * Keeps the next interview of a posting, saved or applied to; the one before, if past, stays in the notes (there is
 * only one at a time). False: no such posting
 */
export function saveNextInterview(jobId: string, profileId: string, next: InterviewInput | null, now = Date.now()): boolean {
  const app = getMatch(jobId, profileId)?.application;
  if (!next && !app) return false;
  const notes = app?.notes ?? '';
  const old = app?.interview;
  const both = notesWithPast(notes, old, next, now);
  const saved = setNextInterview(jobId, profileId, next, both.length <= NOTES_MAX ? both : notes, new Date(now).toISOString());
  // What the bell said is about a day that is no longer so
  if (saved && old && old.at !== next?.at) forgetInterview(jobId, profileId);
  return saved;
}

/** Called for an interview again: the one before, if past, leaves its place to the next, whose day is still to write */
export function anotherInterview(jobId: string, profileId: string, now = Date.now()): void {
  const old = getMatch(jobId, profileId)?.application?.interview;
  if (old && Date.parse(old.at) < now) saveNextInterview(jobId, profileId, null, now);
}

export const followUpDays = (profile: Profile) => profile.notify.followUpDays ?? DEFAULT_FOLLOW_UP_DAYS;

/** Reminders go out between these hours (server time), never at night */
const DAY_START = 9;
const DAY_END = 20;
const daytime = (now: Date) => localHour(now) >= DAY_START && localHour(now) < DAY_END;

const HOUR = 60 * 60_000;
const SOON_MS = REMIND_HOURS_BEFORE * HOUR;

/**
 * What to say about an interview now: the evening before from 18:00, two hours before (also early in the morning),
 * and the day after how it went. Each once; one whose time came while the computer was off goes out when it is on
 * again, until the next one's. One due before its day and time were even written has nothing to say.
 */
export function interviewDue(i: StoredInterview, now = new Date()): InterviewNews | null {
  const start = Date.parse(i.at);
  const day = localDay(new Date(start));
  const soon = start - SOON_MS;
  const eve = localAt(dayPlus(day, -1), REMIND_EVE_HOUR).getTime();
  const after = localAt(dayPlus(day, 1), DAY_START).getTime();
  const t = now.getTime();
  const [news, since]: [InterviewNews | null, number] = t >= after ? ['after', after]
    : t >= start ? [null, 0]
    : t >= soon ? ['soon', soon]
    : t >= eve ? ['eve', eve]
    : [null, 0];
  // The evening's, given late, may count as the last one (sendInterviewNews)
  const told = i.told === news || (i.told === 'soon' && news === 'eve');
  return i.waiting || told || Date.parse(i.setAt) >= since ? null : news;
}

/** The reminders of one profile's interviews: in the bell, and on Telegram when it is on; returns how many went */
export async function sendInterviewNews(profile: Profile, now = new Date()): Promise<number> {
  const telegram = profile.notify.telegram && telegramReady(profile);
  let told = 0;
  for (const { jobId } of interviewsToTell(profile.id)) {
    /** As it is now: it may change, or go, while the messages before it leave */
    const read = () => {
      const interview = interviewsToTell(profile.id).find((i) => i.jobId === jobId)?.interview;
      const news = interview && interviewDue(interview, now);
      const m = news && getMatch(jobId, profile.id);
      return interview && news && m ? { interview, news, m } : null;
    };
    let due = read();
    if (!due) continue;
    noteInterview(due.m, due.interview, due.news, now);
    // «Com'è andato?» can wait for the day on Telegram, as the follow-ups do; not the others, whose time is the interview's
    if (telegram && due.news === 'after' && !daytime(now)) continue;
    if (telegram) {
      const ref = due.news === 'after' ? buttonRef(jobId, profile.id) : undefined;
      try {
        await sendTelegram(() => {
          due = read();
          if (!due) throw new Error('changed or gone before its message left');
          return interviewReminder(due.m, profile, due.interview, due.news, now.getTime());
        }, ref ? interviewKeyboard(ref) : undefined, chatOf(profile));
      } catch (err) {
        log('[interview]', err instanceof Error ? err.message : err);
        continue; // tried again at the next round
      }
    }
    // The evening's, given late and shortly before the last one: it said the same
    const last = due.news === 'eve' && Date.parse(due.interview.at) - now.getTime() < SOON_MS + HOUR;
    markInterviewTold(jobId, profile.id, due.interview.at, last ? 'soon' : due.news);
    told++;
  }
  return told;
}

/** Send the follow-up reminders due for one profile (Telegram on, daytime); returns how many went */
export async function sendFollowUps(profile: Profile, now = new Date()): Promise<number> {
  // The bell first (#262): it tells every due one, with Telegram or not, before Telegram marks it sent
  noteFollowUps(profile, now);
  const days = followUpDays(profile);
  if (!profile.notify.telegram || !telegramReady(profile) || days <= 0) return 0;
  if (!daytime(now)) return 0;
  let sent = 0;
  /** Read again as each message leaves: an application may be put off, answered or put away while those before it do */
  const due = () => followUpsDue(profile.id, new Date(now.getTime() - days * 86_400_000).toISOString());
  for (const jobId of due()) {
    const m = getMatch(jobId, profile.id);
    const since = waitingSince(m?.application ?? null);
    if (!m || !since) continue;
    const waited = daysSince(since, now.getTime());
    const interviewed = m.application!.stage === 'interview';
    const ref = buttonRef(jobId, profile.id);
    const text = [
      interviewed ? `⏰ <b>Nessuna risposta dopo il colloquio di ${waited} giorni fa</b>` : `⏰ <b>Candidatura senza risposta da ${waited} giorni</b>`,
      `${esc(displayTitle(m.title))}${m.employer || m.publisher ? ` · ${esc(employerLabel(m))}` : ''}`,
      '',
      'Un breve messaggio o una telefonata per chiedere a che punto sono mostra interesse. Com\'è andata? Rispondi con i pulsanti.',
      link(m.url, "📄 Apri l'annuncio"),
    ].join('\n');
    try {
      await sendTelegram(() => {
        if (!due().includes(jobId)) throw new Error('put off or answered before its message left');
        return text;
      }, ref ? followUpKeyboard(ref, interviewed) : undefined, chatOf(profile));
      markReminded(jobId, profile.id);
      sent++;
    } catch (err) {
      log('[follow-up]', err instanceof Error ? err.message : err);
      if (due().includes(jobId)) break; // Telegram unreachable: try again at the next round
    }
  }
  return sent;
}
