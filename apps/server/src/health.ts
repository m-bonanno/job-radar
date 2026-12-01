import { TRUST_MIN } from '../../../shared/rules.ts';
import type { Profile } from '../../../shared/types.ts';
import { followUpsDue, getSetting, lastNotifyError, pendingCount, setSetting, sourceStatuses, weekStats } from './db.ts';
import { broadcast } from './events.ts';
import { log } from './log.ts';
import { llmDownSince, sources } from './pipeline.ts';
import { followUpDays } from './applications.ts';
import { listProfiles } from './profiles.ts';
import { botCall, chatOf, esc, sendTelegram, telegramConfigured, telegramReady } from './telegram.ts';
import { telegramChatId, telegramToken } from './settings.ts';
import { localDay, localHour, localTime, TIME_ZONE } from './time.ts';

// Is the radar working? What stopped and since when, for the status page; a Telegram warning once a day
// per problem (the person looking for work only sees Telegram: silence must not mean "broken"); and a
// weekly summary of how the search is going.

const MIN = 60_000;
const HOUR = 60 * MIN;

/** "45 minuti", "26 ore", "3 giorni" */
export function ago(ms: number): string {
  if (ms < HOUR) return `${Math.max(1, Math.round(ms / MIN))} minuti`;
  if (ms < 48 * HOUR) return `${Math.round(ms / HOUR)} ore`;
  return `${Math.round(ms / (24 * HOUR))} giorni`;
}

export interface Problem {
  key: string;
  /** Italian, for the status page and the warning */
  text: string;
  /** Can be told on Telegram (not when Telegram itself is the problem) */
  telegram: boolean;
}

let telegramProblem: string | undefined;

/** What isn't working right now */
export function currentProblems(now = Date.now()): Problem[] {
  const problems: Problem[] = [];
  const rows = new Map(sourceStatuses().map((r) => [r.source, r]));
  for (const s of sources) {
    const row = rows.get(s.id);
    if (!s.enabled() || !row?.last_run_at) continue;
    const lastOk = row.last_ok_at ? Date.parse(row.last_ok_at) : null;
    // A day without a successful search, or at least three runs for sources searched less often
    const limit = Math.max(24 * HOUR, 3 * s.pollMinutes() * MIN);
    const paused = s.pausedUntil?.() ?? 0;
    if (lastOk === null ? row.last_error !== null : now - lastOk > limit) {
      const since = lastOk === null ? 'nessuna ricerca riuscita finora' : `nessuna ricerca riuscita da ${ago(now - lastOk)}`;
      const why = paused
        ? s.id === 'jooble'
          ? ': rifiuta le ricerche per troppe richieste, probabilmente la chiave ha finito la quota (una nuova si chiede su it.jooble.org/api/about)'
          : `: il sito ha chiesto di rallentare, riprovo alle ${localTime(paused)}`
        : row.last_error ? ` («${row.last_error.slice(0, 120)}»)` : '';
      problems.push({ key: `source:${s.id}`, text: `${s.label}: ${since}${why}.`, telegram: true });
    } else if (row.zero_runs * s.pollMinutes() * MIN >= 24 * HOUR && row.zero_runs >= 3) {
      problems.push({
        key: `empty:${s.id}`,
        text: `${s.label}: nessun annuncio nelle ultime ${row.zero_runs} ricerche, forse il sito è cambiato.`,
        telegram: true,
      });
    }
  }
  const down = llmDownSince();
  if (down !== null && now - down > 30 * MIN) {
    const pending = pendingCount();
    problems.push({
      key: 'llm',
      text: `L'AI non risponde da ${ago(now - down)}${pending ? `: ${pending} annunci aspettano la valutazione` : ''}.`,
      telegram: true,
    });
  }
  if (telegramToken()) {
    if (telegramProblem) problems.push({ key: 'telegram', text: telegramProblem, telegram: false });
    const failed = lastNotifyError();
    if (failed) problems.push({ key: 'telegram-send', text: `Gli avvisi su Telegram non partono: «${failed.error.slice(0, 160)}».`, telegram: false });
  }
  return problems;
}

/** Does the bot still work? (token revoked, bot removed from the channel): checked every 15 minutes */
async function checkTelegram(): Promise<void> {
  if (!telegramToken()) {
    telegramProblem = undefined;
    return;
  }
  try {
    const me = await botCall('getMe', {}, { chat: false });
    if (!me.ok) {
      telegramProblem = `Telegram rifiuta il bot: «${me.description ?? me.error_code}». Controlla il token in Impostazioni.`;
      return;
    }
    // Every channel in use: the one in Impostazioni and the profiles' own
    const chats = [...new Set([telegramChatId(), ...listProfiles().filter((p) => p.notify.telegram).map(chatOf)].filter((c): c is string => Boolean(c)))];
    telegramProblem = undefined;
    for (const chatId of chats) {
      const chat = await botCall('getChat', {}, { chatId });
      if (!chat.ok) {
        telegramProblem = `Il bot non vede il canale ${chatId}: «${chat.description ?? chat.error_code}». Controlla l'ID del canale e che il bot ne sia amministratore.`;
        break;
      }
    }
  } catch {
    // Telegram unreachable: not the bot's fault, the alerts are retried anyway
  }
}

const alertsOn = (): Profile[] => listProfiles().filter((p) => p.notify.telegram && telegramReady(p));

/** One Telegram warning per problem a day; a solved problem can be told again when it comes back */
async function warn(): Promise<void> {
  const problems = currentProblems();
  const active = new Set(problems.map((p) => p.key));
  for (const key of ['source:jooble', 'source:linkedin', 'source:freehire', 'empty:jooble', 'empty:linkedin', 'empty:freehire', 'llm']) {
    if (!active.has(key)) setSetting(`health:${key}`, '');
  }
  // To the channel in Impostazioni, else to each profile's own channel
  const chats = telegramConfigured() ? [telegramChatId()!] : [...new Set(alertsOn().map((p) => chatOf(p)!))];
  if (!chats.length) return;
  for (const p of problems.filter((x) => x.telegram)) {
    const last = getSetting(`health:${p.key}`);
    if (last && Date.now() - Date.parse(last) < 24 * HOUR) continue;
    try {
      for (const chatId of chats) {
        await sendTelegram(`⚠️ <b>Job Radar ha un problema</b>\n${esc(p.text)}\nI dettagli sono nella pagina Stato di Job Radar.`, undefined, chatId);
      }
      setSetting(`health:${p.key}`, new Date().toISOString());
    } catch (err) {
      log('[health] warning:', err instanceof Error ? err.message : err);
      return;
    }
  }
}

const isMonday = (d: Date) => new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, weekday: 'short' }).format(d) === 'Mon';

/** Monday's summary of the past week, for each profile with alerts on (at the digest hour, else at 9) */
export async function sendWeekly(now = new Date()): Promise<void> {
  if (!isMonday(now)) return;
  const today = localDay(now);
  for (const profile of alertsOn()) {
    if (localHour(now) < (profile.notify.digestHour ?? 9) || getSetting(`weekly:${profile.id}`) === today) continue;
    const since = new Date(now.getTime() - 7 * 24 * HOUR).toISOString();
    const w = weekStats(profile.id, since, profile.notify.minScore, TRUST_MIN);
    const due = followUpsDue(profile.id, new Date(now.getTime() - followUpDays(profile) * 24 * HOUR).toISOString()).length;
    const problems = currentProblems().filter((p) => p.telegram);
    const lines = [
      `📊 <b>La settimana di Job Radar${listProfiles().length > 1 ? ` · ${esc(profile.name)}` : ''}</b>`,
      `Annunci trovati: ${w.seen}, adatti: ${w.good}`,
      `Salvati da rivedere: ${w.saved}`,
      `Candidature inviate: ${w.applied} · in attesa di risposta: ${w.waiting} · colloqui o proposte: ${w.interviews}`,
      ...(due ? [`⏰ Da sollecitare: ${due}`] : []),
      problems.length ? `⚠️ ${problems.length === 1 ? 'C\'è un problema' : `Ci sono ${problems.length} problemi`}: vedi la pagina Stato.` : '✅ Il radar funziona.',
    ];
    try {
      await sendTelegram(lines.join('\n'), undefined, chatOf(profile));
      setSetting(`weekly:${profile.id}`, today);
    } catch (err) {
      log('[health] weekly:', err instanceof Error ? err.message : err);
    }
  }
}

export function startHealth(): void {
  const tick = async () => {
    try {
      await checkTelegram();
      await warn();
      await sendWeekly();
      broadcast('status', {});
    } catch (err) {
      log('[health]', err instanceof Error ? err.message : err);
    }
  };
  setTimeout(() => void tick(), 2 * MIN);
  setInterval(() => void tick(), 15 * MIN);
}
