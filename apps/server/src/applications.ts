import { APP_STAGES, DEFAULT_FOLLOW_UP_DAYS, daysSince } from '../../../shared/rules.ts';
import type { AppStage, Application } from '../../../shared/types.ts';
import { followUpsDue, getMatch, markReminded } from './db.ts';
import { log } from './log.ts';
import { esc, link, sendTelegram } from './telegram.ts';
import type { Profile } from './types.ts';

// Applications: the user marks a job as applied, then keeps its stage and notes up to date. When one
// waits for an answer longer than the profile's follow-up days, the UI suggests following it up and,
// with Telegram alerts on, one reminder goes to the channel (daytime only).

/** The date, stage and notes sent by the UI, checked; or an Italian error message */
export function applicationUpdate(body: unknown): Pick<Application, 'at' | 'stage' | 'notes'> | string {
  if (typeof body !== 'object' || body === null) return 'Dati non validi';
  const b = body as Record<string, unknown>;
  const at = typeof b.at === 'string' ? Date.parse(b.at) : NaN;
  if (!Number.isFinite(at) || at > Date.now() + 86_400_000 || at < Date.parse('2000-01-01')) return 'Data non valida';
  if (!APP_STAGES.includes(b.stage as AppStage)) return 'Stato non valido';
  const notes = typeof b.notes === 'string' ? b.notes.trim() : '';
  if (notes.length > 4000) return 'Note troppo lunghe (massimo 4000 caratteri)';
  return { at: new Date(at).toISOString(), stage: b.stage as AppStage, notes };
}

export const followUpDays = (profile: Profile) => profile.notify.followUpDays ?? DEFAULT_FOLLOW_UP_DAYS;

/** Reminders go out between these hours (server time), never at night */
const DAY_START = 9;
const DAY_END = 20;

/** Send the follow-up reminders due for one profile (Telegram on, daytime); returns how many went */
export async function sendFollowUps(profile: Profile, now = new Date()): Promise<number> {
  const days = followUpDays(profile);
  if (!profile.notify.telegram || days <= 0) return 0;
  if (now.getHours() < DAY_START || now.getHours() >= DAY_END) return 0;
  let sent = 0;
  for (const jobId of followUpsDue(profile.id, new Date(now.getTime() - days * 86_400_000).toISOString())) {
    const m = getMatch(jobId, profile.id);
    if (!m?.application) continue;
    const waited = daysSince(m.application.at, now.getTime());
    try {
      await sendTelegram([
        `⏰ <b>Candidatura senza risposta da ${waited} giorni</b>`,
        `${esc(m.title)}${m.company ? ` · ${esc(m.company)}` : ''}`,
        '',
        "Un breve messaggio o una telefonata per chiedere a che punto sono mostra interesse. Se ti hanno risposto, segnalo in Job Radar (Candidature).",
        link(m.url, "📄 Apri l'annuncio"),
      ].join('\n'));
      markReminded(jobId, profile.id);
      sent++;
    } catch (err) {
      log('[follow-up]', err instanceof Error ? err.message : err);
      break; // Telegram unreachable: try again at the next round
    }
  }
  return sent;
}
