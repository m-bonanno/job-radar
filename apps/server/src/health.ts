import { TRUST_MIN } from '../../../shared/rules.ts';
import { SOURCES } from '../../../shared/sources.ts';
import type { Profile, SourceHealth } from '../../../shared/types.ts';
import {
  followUpsDue, getSetting, lastNotifyError, pendingCount, setSetting, sourceStatuses, weekStats, type SourceStatusRow,
} from './db.ts';
import { broadcast } from './events.ts';
import { log } from './log.ts';
import { llmDownSince, sources } from './pipeline.ts';
import { followUpDays } from './applications.ts';
import { listProfiles } from './profiles.ts';
import { botCall, chatOf, esc, sendTelegram, telegramConfigured, telegramReady } from './telegram.ts';
import { telegramChatId, telegramToken } from './settings.ts';
import type { Source } from './types.ts';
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

/** "alle 14:30", "domani alle 9:00", "il 5 dicembre alle 9:00" (local time) */
export function whenText(ms: number, now = Date.now()): string {
  const day = localDay(new Date(ms));
  if (day === localDay(new Date(now))) return `alle ${localTime(ms)}`;
  if (day === localDay(new Date(now + 24 * HOUR))) return `domani alle ${localTime(ms)}`;
  return `il ${new Date(ms).toLocaleDateString('it-IT', { day: 'numeric', month: 'long', timeZone: TIME_ZONE })} alle ${localTime(ms)}`;
}

type SourceRun = Pick<SourceStatusRow, 'last_run_at' | 'last_ok_at' | 'last_error'>;

/**
 * How a source is doing, for the status page: off, without its key, searching, paused (it resumes by itself),
 * partial (its last run worked but some searches failed), failing (its last run failed entirely) or ok.
 */
export function sourceHealth(
  s: Pick<Source, 'id' | 'enabled' | 'pausedUntil' | 'pauseNote'>,
  row: SourceRun | undefined,
  at: { running: boolean; nextRunAt: string | null; now?: number },
): SourceHealth {
  const now = at.now ?? Date.now();
  if (!s.enabled()) {
    return SOURCES[s.id]?.needsKey ? { state: 'nokey', label: 'Manca la chiave', note: null } : { state: 'off', label: 'Spenta', note: null };
  }
  if (at.running) return { state: 'searching', label: 'Sta cercando…', note: null };
  const lastOk = row?.last_ok_at ? ` Ultima ricerca riuscita ${ago(now - Date.parse(row.last_ok_at))} fa.` : '';
  const paused = s.pausedUntil?.() ?? 0;
  if (paused > now) {
    return {
      state: 'paused', label: 'In pausa',
      note: s.pauseNote ?? `Il sito ha chiesto di rallentare: riprendo da solo ${whenText(paused, now)}. Non serve fare niente.${lastOk}`,
    };
  }
  const error = row?.last_error;
  if (!row || !error) return { state: 'ok', label: 'Attiva', note: null };
  const retry = at.nextRunAt ? `: riprovo ${whenText(Date.parse(at.nextRunAt), now)}` : '';
  if (row.last_ok_at !== null && row.last_ok_at === row.last_run_at) {
    return { state: 'partial', label: 'Funziona in parte', note: `Alcune ricerche dell'ultimo giro non sono riuscite, le altre sì${retry}.` };
  }
  let note = `L'ultima ricerca non è riuscita${retry}.${lastOk}`;
  if (/\b(401|403)\b/.test(error) && SOURCES[s.id]?.needsKey) note = 'La chiave non funziona: controllala in Impostazioni.';
  else if (/timeout|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNRE|fetch failed|aborted/i.test(error)) {
    note = 'Il sito non ha risposto: controlla la connessione a internet.';
  }
  return { state: 'failing', label: 'Non funziona', note };
}

/**
 * A source without a working search for a day (or three of its runs, for sources searched less often), or one
 * that keeps finding no postings at all. A pause still running is never told on Telegram: it ends by itself.
 */
export function sourceProblem(
  s: Pick<Source, 'id' | 'label' | 'enabled' | 'pollMinutes' | 'pausedUntil'>,
  row: SourceStatusRow | undefined,
  now = Date.now(),
): Problem | undefined {
  if (!s.enabled() || !row?.last_run_at) return undefined;
  const lastOk = row.last_ok_at ? Date.parse(row.last_ok_at) : null;
  const limit = Math.max(24 * HOUR, 3 * s.pollMinutes() * MIN);
  const paused = s.pausedUntil?.() ?? 0;
  if (lastOk === null ? row.last_error !== null : now - lastOk > limit) {
    const since = lastOk === null ? 'nessuna ricerca riuscita finora' : `nessuna ricerca riuscita da ${ago(now - lastOk)}`;
    const why = paused > now
      ? s.id === 'jooble'
        ? ': rifiuta le ricerche per troppe richieste, probabilmente la chiave ha finito la quota (una nuova si chiede su it.jooble.org/api/about)'
        : `: il sito ha chiesto di rallentare, riprovo alle ${localTime(paused)}`
      : row.last_error ? ` («${row.last_error.slice(0, 120)}»)` : '';
    return { key: `source:${s.id}`, text: `${s.label}: ${since}${why}.`, telegram: paused <= now };
  }
  if (row.zero_runs * s.pollMinutes() * MIN >= 24 * HOUR && row.zero_runs >= 3) {
    return {
      key: `empty:${s.id}`,
      text: `${s.label}: nessun annuncio nelle ultime ${row.zero_runs} ricerche, forse il sito è cambiato.`,
      telegram: true,
    };
  }
  return undefined;
}

/** What isn't working right now */
export function currentProblems(now = Date.now()): Problem[] {
  const rows = new Map(sourceStatuses().map((r) => [r.source, r]));
  const problems = sources.map((s) => sourceProblem(s, rows.get(s.id), now)).filter((p) => p !== undefined);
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
  for (const key of [...sources.flatMap((s) => [`source:${s.id}`, `empty:${s.id}`]), 'llm']) {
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
