import {
  dayAndTime, INTERVIEW_MODE_LABEL, INTERVIEW_MODES, interviewAhead, longDay, remindersLeft, shortDate,
} from '../../../shared/interview.ts';
import type { Interview, InterviewMode, Match, Profile } from '../../../shared/types.ts';
import { interviewInput, saveNextInterview } from './applications.ts';
import { getMatch } from './db.ts';
import { jobLine } from './interview.ts';
import type { Keyboard, WhenAction } from './messages.ts';
import { dayPlus, localAt, localDay, localTime, TIME_ZONE } from './time.ts';

// «Colloquio fissato» on Telegram asks when (#377): a message of its own, which each button writes again: the day, the
// time, then what was saved. What the buttons don't offer (a day further on, 10:15, the place or the link) is written in
// the app.

/** The days offered, from today */
const DAYS = 14;
const IN_APP = 'in Job Radar → Candidature';

/** Why an old button changes nothing any more */
export const goneOn = (m: Match | undefined): string => (m?.userState === 'applied'
  ? `La candidatura è andata avanti nel frattempo: la trovi ${IN_APP}` : 'Questo annuncio non è più tra le candidature');

export interface Asked { html: string; keyboard: Keyboard }

const inRows = <T>(all: T[], size: number): T[][] => Array.from({ length: Math.ceil(all.length / size) }, (_, i) => all.slice(i * size, (i + 1) * size));

/** The times offered on a day, every half hour from 8:00 to 19:30, without those gone by */
const timesOf = (day: string, now: number): string[] =>
  Array.from({ length: 24 }, (_, i) => localAt(day, 8, i * 30).getTime()).filter((at) => at > now).map((at) => localTime(at));

/** The interview an application has fixed, until it starts: a day chosen from then on is another interview's */
export function nextInterview(m: Match | undefined, now = Date.now()): Interview | null {
  const next = m && interviewAhead(m, now);
  return next && Date.parse(next.interview.at) > now ? next.interview : null;
}

const button = (ref: string) => (text: string, action: WhenAction, chosen = '') => ({ text, callback_data: `jr:${action}:${ref}${chosen && `:${chosen}`}` });

export function askDay(m: Match, profile: Profile, ref: string, now = Date.now()): Asked {
  const b = button(ref);
  const today = localDay(new Date(now));
  const days = Array.from({ length: DAYS }, (_, i) => dayPlus(today, i)).filter((day) => timesOf(day, now).length > 0);
  const was = nextInterview(m, now);
  return {
    html: [
      '🗓 <b>Che giorno è il colloquio?</b>',
      jobLine(m, profile),
      was && `Resta segnato ${dayAndTime(was)}, finché non ne scegli un altro.`,
      `È più avanti, o non lo sai ancora? Lo scrivi ${IN_APP}.`,
    ].filter(Boolean).join('\n'),
    // Each with its date: «oggi» would be wrong when read tomorrow
    keyboard: { inline_keyboard: inRows(days.map((day) => b(shortDate({ at: localAt(day, 12).toISOString(), zone: TIME_ZONE }), 'd', day)), 3) },
  };
}

function askTime(m: Match, profile: Profile, ref: string, day: string, times: string[]): Asked {
  const b = button(ref);
  return {
    html: `🗓 <b>A che ora, ${longDay({ at: localAt(day, 12).toISOString(), zone: TIME_ZONE })}?</b>\n${jobLine(m, profile)}\nUn'altra ora, come le 10:15? Scrivi giorno e ora ${IN_APP}.`,
    keyboard: { inline_keyboard: [...inRows(times.map((time) => b(time, 't', `${day}T${time}`)), 4), [b('↩️ Un altro giorno', 'b')]] },
  };
}

const MODE_BUTTON: Record<InterviewMode, string> = { place: '🏢 È di persona', online: '💻 È online', phone: '📞 È al telefono' };
/** What is still missing of it, written in the app */
const MISSING: Partial<Record<InterviewMode, string>> = { place: 'Il posto, se non è dove si lavora,', online: 'Il link' };

function fixed(m: Match, profile: Profile, ref: string, i: Interview, now: number): Asked {
  const b = button(ref);
  const left = profile.notify.telegram ? remindersLeft(i, now) : '';
  const missing = !i.where && MISSING[i.mode];
  return {
    html: [
      `✅ <b>Colloquio ${dayAndTime(i)}</b>, ${INTERVIEW_MODE_LABEL[i.mode].toLowerCase()}.`,
      jobLine(m, profile),
      [left && `Te lo ricordo ${left}, se Job Radar è acceso.`, missing && `${missing} lo scrivi ${IN_APP}.`].filter(Boolean).join(' '),
    ].filter(Boolean).join('\n'),
    keyboard: {
      inline_keyboard: [
        ...(i.where ? [] : [INTERVIEW_MODES.filter((mode) => mode !== i.mode).map((mode) => b(MODE_BUTTON[mode], 'm', mode))]),
        [b('✏️ Cambia giorno e ora', 'b')],
      ],
    },
  };
}

/**
 * A button of these pressed (`chosen`: its day, time or way): what Telegram says at once, and what the message becomes
 * (none: its buttons go). `saved`: the application changed
 */
export function whenPressed(jobId: string, profile: Profile, ref: string, action: WhenAction, chosen: string, now = Date.now()): {
  said?: string; message?: Asked; saved?: boolean;
} {
  const m = getMatch(jobId, profile.id);
  if (m?.userState !== 'applied' || m.application?.stage !== 'interview') return { said: goneOn(m) };
  // How it is held may have been said before it started, with the computer off until then
  const was = action === 'm' ? interviewAhead(m, now)?.interview : nextInterview(m, now);
  const again = (said?: string) => ({ said, message: askDay(m, profile, ref, now) });
  if (action === 'b') return again();
  if (action === 'd') {
    const times = timesOf(chosen, now);
    return times.length ? { message: askTime(m, profile, ref, chosen, times) } : again('Questo giorno è passato: scegline un altro');
  }
  let next;
  if (action === 't') {
    // Its place or link, if already written in the app, stays
    next = interviewInput({ at: chosen, mode: was?.mode ?? 'place', where: was?.where ?? '' }, now);
    if (!next || typeof next === 'string' || Date.parse(next.at) <= now) return again('Questa ora è passata: scegline un\'altra');
  } else {
    if (!was) return again();
    // Written in the app since: another way to hold it would lose them
    if (was.where) return { said: `Il posto o il link sono già scritti: li cambi ${IN_APP}`, message: fixed(m, profile, ref, was, now) };
    next = { at: was.at, mode: INTERVIEW_MODES.find((id) => id === chosen) ?? was.mode, where: '' };
  }
  saveNextInterview(jobId, profile.id, next, now);
  const kept = getMatch(jobId, profile.id)!;
  return { said: 'Salvato', message: fixed(kept, profile, ref, kept.application!.interview!, now), saved: true };
}
