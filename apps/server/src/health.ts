import { QUIET_DAY_HOUR, TRUST_MIN } from '../../../shared/rules.ts';
import { SOURCES } from '../../../shared/sources.ts';
import type { AiSetup, Profile, SourceHealth, StatusProblem } from '../../../shared/types.ts';
import { statfsSync } from 'node:fs';
import { config } from './config.ts';
import {
  alertsSentSince, backupInfo, followUpsDue, getSetting, jobsSince, lastNotifyError, pendingCount, profileKey, setSetting,
  sourceStatuses, weekStats, type SourceStatusRow,
} from './db.ts';
import { broadcast } from './events.ts';
import { log } from './log.ts';
import { telegramPlain } from './plainError.ts';
import { aiSetup } from './models.ts';
import { offMessage, quietDayMessage, stoppedMessage } from './messages.ts';
import { whose } from './bot.ts';
import { usesCloud } from './cloudAi.ts';
import { llmDownSince, sources } from './pipeline.ts';
import { cloudStopped, withoutAi } from './scorer.ts';
import { followUpDays } from './applications.ts';
import { aiSpendProblems, tellAiSpend } from './aiSpend.ts';
import { tickNotifications } from './notifications.ts';
import { listProfiles } from './profiles.ts';
import { askBot, botCall, chatOf, esc, sendTelegram, telegramReady } from './telegram.ts';
import { keyRefused, telegramChatId, telegramToken, telegramWarnChatId } from './settings.ts';
import type { Source } from './types.ts';
import { localDay, localHour, localMidnight, localTime, mondayOf, TIME_ZONE } from './time.ts';
import { tellUpdate, updateProblem, weeklyUpdateLine } from './updates.ts';

// Is the radar working? What stopped and since when, for the status page; a Telegram warning once a day
// per problem to whoever installed it, and one line to the person looking for work when alerts stop (they
// only see Telegram: silence must not mean "broken"); the time it was off and a line on quiet days; and a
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
  /** Italian, in plain words, for the status page and the warning */
  text: string;
  /** The error as it came (a site's, Telegram's): «Dettagli tecnici» in Stato, and the warning on Telegram */
  detail?: string;
  /** Where it is fixed: the button in Stato */
  action?: StatusProblem['action'];
  /** Can be told on Telegram (not when Telegram itself is the problem) */
  telegram: boolean;
}

/** The buttons of the problems, by where each one is fixed */
const OPEN_SOURCES = { label: 'Apri le fonti', section: 'fonti' } as const;
const OPEN_MODEL = { label: 'Apri Modello AI', section: 'modello' } as const;
const OPEN_TELEGRAM = { label: 'Apri Telegram', section: 'telegram' } as const;

let telegramProblem: Pick<Problem, 'text' | 'detail'> | undefined;

/** "alle 14:30", "domani alle 9:00", "il 5 dicembre alle 9:00" (local time) */
export function whenText(ms: number, now = Date.now()): string {
  const day = localDay(new Date(ms));
  if (day === localDay(new Date(now))) return `alle ${localTime(ms)}`;
  if (day === localDay(new Date(now + 24 * HOUR))) return `domani alle ${localTime(ms)}`;
  return `il ${new Date(ms).toLocaleDateString('it-IT', { day: 'numeric', month: 'long', timeZone: TIME_ZONE })} alle ${localTime(ms)}`;
}

type SourceRun = Pick<SourceStatusRow, 'last_run_at' | 'last_ok_at' | 'last_error'>;

/** No working search for a day, or three of its runs for a source searched less often; or none ever */
const stuck = (s: Pick<Source, 'pollMinutes'>, row: SourceRun, now: number): boolean => (row.last_ok_at === null
  ? row.last_error !== null : now - Date.parse(row.last_ok_at) > Math.max(24 * HOUR, 3 * s.pollMinutes() * MIN));

/**
 * How a source is doing, for the status page: off, on with nobody to search for, without its key, searching, paused (it
 * resumes by itself), partial (its last run worked but some searches failed), failing (its last run failed entirely) or ok.
 */
export function sourceHealth(
  s: Pick<Source, 'id' | 'enabled' | 'hasKey' | 'unused' | 'pollMinutes' | 'pausedUntil' | 'pauseNote'>,
  row: SourceRun | undefined,
  at: { running: boolean; nextRunAt: string | null; now?: number },
): SourceHealth {
  const now = at.now ?? Date.now();
  if (!s.enabled()) {
    const unused = s.unused?.();
    if (unused) return { state: 'unused', label: unused, note: null };
    // A source with its key but switched off is off like the others (#248)
    const noKey = s.hasKey ? !s.hasKey() : SOURCES[s.id]?.needsKey;
    return noKey ? { state: 'nokey', label: 'Manca la chiave', note: null } : { state: 'off', label: 'Spenta', note: null };
  }
  if (at.running) return { state: 'searching', label: 'Sta cercando…', note: null };
  const lastOk = row?.last_ok_at ? ` Ultima ricerca riuscita ${ago(now - Date.parse(row.last_ok_at))} fa.` : '';
  const paused = s.pausedUntil?.() ?? 0;
  if (paused > now) {
    // Jooble refusing for that long is a problem in Stato, with a new key to ask for (sourceProblem)
    const wait = s.id === 'jooble' && row && stuck(s, row, now) ? '' : ' Non serve fare niente.';
    return {
      state: 'paused', label: 'In pausa',
      note: s.pauseNote ?? `Il sito ha chiesto di rallentare: riprendo da solo ${whenText(paused, now)}.${wait}${lastOk}`,
    };
  }
  const error = row?.last_error;
  if (!row || !error) return { state: 'ok', label: 'Attiva', note: null };
  const retry = at.nextRunAt ? `: riprovo ${whenText(Date.parse(at.nextRunAt), now)}` : '';
  if (row.last_ok_at !== null && row.last_ok_at === row.last_run_at) {
    return { state: 'partial', label: 'Funziona in parte', note: `Alcune ricerche dell'ultimo giro non sono riuscite, le altre sì${retry}.` };
  }
  let note = `L'ultima ricerca non è riuscita${retry}.${lastOk}`;
  if (keyRefused(error) && SOURCES[s.id]?.needsKey) note = 'La chiave non funziona: controllala in Impostazioni.';
  else if (/timeout|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNRE|fetch failed|aborted/i.test(error)) {
    note = 'Il sito non ha risposto: controlla la connessione a internet.';
  }
  return { state: 'failing', label: 'Non funziona', note };
}

/** A source paused by its own backoff is told on Telegram only after this long without a working search */
const PAUSE_TELL_MS = 72 * HOUR;

/**
 * A source without a working search for a day (or three of its runs, for sources searched less often), or one
 * that keeps finding no postings at all. A pause ends by itself: while the postings still come from the other
 * sources (`othersWork`), a source in its backoff is told on Telegram only after 3 days.
 */
export function sourceProblem(
  s: Pick<Source, 'id' | 'enabled' | 'pollMinutes' | 'pausedUntil' | 'backingOff'>,
  row: SourceStatusRow | undefined,
  now = Date.now(),
  othersWork = false,
): Problem | undefined {
  if (!s.enabled() || !row?.last_run_at) return undefined;
  const lastOk = row.last_ok_at ? Date.parse(row.last_ok_at) : null;
  const paused = s.pausedUntil?.() ?? 0;
  if (stuck(s, row, now)) {
    const since = lastOk === null ? 'finora' : `da ${ago(now - lastOk)}`;
    const label = SOURCES[s.id].label;
    if (paused > now || s.backingOff?.()) {
      const why = s.id === 'jooble'
        ? 'rifiuta le ricerche per troppe richieste, probabilmente la chiave ha finito la quota (una nuova si chiede su it.jooble.org/api/about)'
        : `il sito ha chiesto di rallentare${paused > now ? `, riprovo ${whenText(paused, now)}` : ''}`;
      return {
        key: `source:${s.id}`,
        text: `${label} è in pausa${othersWork ? ': gli annunci arrivano dalle altre fonti' : ''}. Nessuna ricerca riuscita ${since}: ${why}.`,
        // Jooble's key is changed in Impostazioni; a site that asked to slow down needs nothing
        ...(s.id === 'jooble' && { action: OPEN_SOURCES }),
        telegram: !othersWork || (lastOk !== null && now - lastOk > PAUSE_TELL_MS),
      };
    }
    return {
      key: `source:${s.id}`, text: `${label}: nessuna ricerca riuscita ${since}.`,
      ...(row.last_error && { detail: row.last_error.slice(0, 300) }),
      action: OPEN_SOURCES, telegram: true,
    };
  }
  if (row.zero_runs * s.pollMinutes() * MIN >= 24 * HOUR && row.zero_runs >= 3) {
    return {
      key: `empty:${s.id}`,
      text: `${SOURCES[s.id].label}: nessun annuncio nelle ultime ${row.zero_runs} ricerche, forse il sito è cambiato.`,
      telegram: true,
    };
  }
  return undefined;
}

/** Below this, the database and its copies may stop being written */
const DISK_LOW = 2e9;

/**
 * The database copies and the disk: no copy for two days (the daily one keeps failing, or the app wasn't
 * running), or less than 2 GB free where the data is. Both are told on Telegram: nobody looks at data/backups.
 */
export function storageProblems(
  backup: { lastAt: string | null; error: string | null }, freeBytes: number | null, now = Date.now(),
): Problem[] {
  const problems: Problem[] = [];
  const last = backup.lastAt ? Date.parse(backup.lastAt) : null;
  if (last !== null ? now - last > 48 * HOUR : backup.error !== null) {
    const since = last !== null ? `Nessuna copia del database da ${ago(now - last)}` : 'Nessuna copia del database finora';
    problems.push({ key: 'backup', text: `${since}.`, ...(backup.error && { detail: backup.error.slice(0, 300) }), telegram: true });
  }
  if (freeBytes !== null && freeBytes < DISK_LOW) {
    const gb = (freeBytes / 1e9).toLocaleString('it-IT', { maximumFractionDigits: 1 });
    problems.push({
      key: 'disk',
      text: `Spazio su disco quasi finito: ${gb} GB liberi. Senza spazio Job Radar non salva più annunci né copie.`,
      telegram: true,
    });
  }
  return problems;
}

/** Free bytes on the disk that holds data/ (null: unknown) */
function freeBytes(): number | null {
  try {
    const s = statfsSync(config.dataDir);
    return s.bavail * s.bsize;
  } catch {
    return null;
  }
}

/**
 * What isn't working right now. `setup`: the AI is still to install (aiSetup), a step «Stato» shows apart, so its
 * postings waiting are no breakdown.
 */
export function currentProblems(now = Date.now(), setup: AiSetup | null = null): Problem[] {
  const rows = new Map(sourceStatuses().map((r) => [r.source, r]));
  // Sources with a working search in the last day
  const working = sources.filter((s) => {
    const ok = rows.get(s.id)?.last_ok_at;
    return s.enabled() && ok && now - Date.parse(ok) < 24 * HOUR;
  });
  // Off or asleep until a moment ago: a source that was working gets its time to search before it counts as stuck
  const waiting = (s: Source, row: SourceStatusRow | undefined) =>
    row !== undefined && now - startedAt < START_GRACE_MS && stuck(s, row, now) && !stuck(s, row, aliveBefore);
  const problems = sources
    .filter((s) => !waiting(s, rows.get(s.id)))
    .map((s) => sourceProblem(s, rows.get(s.id), now, working.some((w) => w.id !== s.id)))
    .filter((p) => p !== undefined);
  const down = llmDownSince();
  if (down !== null && now - down > 30 * MIN && !setup) {
    const pending = pendingCount();
    problems.push({
      key: 'llm',
      text: `L'AI non risponde da ${ago(now - down)}${pending ? `: ${pending} annunci aspettano la valutazione` : ''}.`,
      action: OPEN_MODEL,
      telegram: true,
    });
  }
  problems.push(...storageProblems(backupInfo(), freeBytes(), now));
  problems.push(...aiSpendProblems(listProfiles(), new Date(now)));
  const behind = updateProblem(now);
  if (behind) problems.push(behind);
  if (telegramToken()) {
    if (telegramProblem) problems.push({ key: 'telegram', ...telegramProblem, action: OPEN_TELEGRAM, telegram: false });
    const failed = lastNotifyError();
    if (failed) {
      problems.push({
        key: 'telegram-send', text: `Gli avvisi su Telegram non partono. ${telegramPlain(failed.error)}`,
        detail: failed.error.slice(0, 300), action: OPEN_TELEGRAM, telegram: false,
      });
    }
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
    // Also what Impostazioni shows: «Collegato al bot @nome», or that Telegram turned the token down
    const me = await askBot();
    // Telegram unreachable: not the bot's fault, the alerts are retried anyway
    if (!me.ok && !me.reached) return;
    if (!me.ok) {
      telegramProblem = { text: 'Telegram rifiuta il bot: controlla il token in Impostazioni → Telegram.', detail: me.detail };
      return;
    }
    // Every chat in use: the channel in Impostazioni, the profiles' own and the one for technical warnings
    const channels = [telegramChatId(), ...listProfiles().filter((p) => p.notify.telegram).map(chatOf)];
    const warnings = telegramWarnChatId();
    const chats = [...new Set([...channels, warnings].filter((c): c is string => Boolean(c)))];
    telegramProblem = undefined;
    for (const chatId of chats) {
      const chat = await botCall('getChat', {}, { chatId });
      if (!chat.ok) {
        telegramProblem = {
          text: chatId === warnings && !channels.includes(chatId)
            ? 'Il bot non raggiunge la chat degli avvisi tecnici: scegline un\'altra in Impostazioni → Telegram.'
            : `Il bot non vede il canale ${chatId}: controlla l'ID del canale e che il bot ne sia amministratore.`,
          detail: String(chat.description ?? chat.error_code),
        };
        break;
      }
    }
  } catch {
    // Telegram unreachable: not the bot's fault, the alerts are retried anyway
  }
}

const alertsOn = (): Profile[] => listProfiles().filter((p) => p.notify.telegram && telegramReady(p));

// Two audiences on Telegram. The technical warnings (each problem, the time Job Radar was off) go to the chat
// chosen in «Avvisi tecnici», usually whoever manages Job Radar: none by default, and then they show only on the
// Stato page. The job seeker's channel hears only what changes what they get: alerts stopped, postings of the
// hours it was off may be missing, a quiet day, and the weekly summary.

/** The chat for technical warnings, when it is set and the bot can write */
const warnChat = (): string | undefined => (telegramToken() ? telegramWarnChatId() : undefined);

/**
 * One Telegram warning per problem a day, in the technical warnings chat; a solved problem can be told again
 * when it comes back
 */
export async function sendWarnings(now = Date.now()): Promise<void> {
  const problems = currentProblems(now, await aiSetup());
  const active = new Set(problems.map((p) => p.key));
  const keys = [...sources.flatMap((s) => [`source:${s.id}`, `empty:${s.id}`]), ...listProfiles().map((p) => `ai-key:${p.id}`), 'llm', 'backup', 'disk'];
  for (const key of keys) {
    if (!active.has(key)) setSetting(`health:${key}`, '');
  }
  const chatId = warnChat();
  if (!chatId) return;
  for (const p of problems.filter((x) => x.telegram)) {
    const last = getSetting(`health:${p.key}`);
    if (last && now - Date.parse(last) < 24 * HOUR) continue;
    try {
      // The installer's chat: the error as it came too, for whoever looks into it
      const detail = p.detail ? `\n<code>${esc(p.detail.slice(0, 200))}</code>` : '';
      await sendTelegram(`⚠️ <b>Job Radar ha un problema</b>\n${esc(p.text)}${detail}\nI dettagli sono nella pagina Stato di Job Radar.`, undefined, chatId);
      setSetting(`health:${p.key}`, new Date(now).toISOString());
    } catch (err) {
      log('[health] warning:', err instanceof Error ? err.message : err);
      return;
    }
  }
}

/** No source found postings for this long while Job Radar was running: alerts stopped */
const STOP_SOURCES_MS = 24 * HOUR;
/** The AI hasn't answered for this long: alerts stopped */
const STOP_LLM_MS = 2 * HOUR;
/** After a start the sources get this long to work again before they count as stopped (the network wakes up) */
const START_GRACE_MS = 2 * HOUR;

/** When this run of Job Radar started or the computer woke up (noteStart), and the last sign of life before that */
let startedAt = Date.now();
let aliveBefore = startedAt;

/**
 * Since when alerts stopped entirely (ms), or null: no enabled source had a working search for a day (and
 * Job Radar has been running for a while, so it isn't only the time it was off; or the day had passed already at the last
 * sign of life, `before`, and a search failed again since), or the AI hasn't answered for 2 hours. A source that never
 * worked doesn't count, nor an AI still to install (`setup`, aiSetup: there were no alerts to stop, #225): that is an
 * install not finished yet.
 */
export function stoppedSince(
  all: Pick<Source, 'id' | 'enabled'>[], rows: Pick<SourceStatusRow, 'source' | 'last_ok_at' | 'last_run_at'>[], llmDown: number | null,
  now = Date.now(), runningSince = startedAt, setup: AiSetup | null = null, before = aliveBefore,
): number | null {
  const on = new Set(all.filter((s) => s.enabled()).map((s) => s.id));
  const oks = rows.filter((r) => on.has(r.source) && r.last_ok_at).map((r) => Date.parse(r.last_ok_at!));
  const since: number[] = [];
  const lastOk = oks.length ? Math.max(...oks) : null;
  const failedAgain = rows.some((r) => on.has(r.source) && Date.parse(r.last_run_at ?? '') > before);
  if (lastOk !== null && now - lastOk > STOP_SOURCES_MS
    && (now - runningSince > START_GRACE_MS || (before - lastOk > STOP_SOURCES_MS && failedAgain))) since.push(lastOk);
  if (llmDown !== null && !setup && now - llmDown > STOP_LLM_MS) since.push(llmDown);
  return since.length ? Math.min(...since) : null;
}

/**
 * stoppedSince for a profile: the AI on this computer counts only for whoever uses it. A stop already told gets no time to
 * search first after a start, or a laptop closed at night would tell it again every morning
 */
const stopped = async (now: number, profileId: string) => stoppedSince(
  sources, sourceStatuses(), usesCloud(profileId) ? null : llmDownSince(), now,
  getSetting(profileKey('stoppedTold', profileId)) ? 0 : startedAt, await aiSetup(),
);

/**
 * The job seeker's one line when alerts stop, once per stop on each channel, or once per person where it goes on for
 * others there (none where the technical warnings already go: they have the details); forgotten when the radar works
 * again, so the next stop is told too
 */
export async function tellStopped(now = Date.now()): Promise<void> {
  const warnings = warnChat();
  const told = new Set<string>();
  const alerts = alertsOn();
  for (const profile of listProfiles()) {
    const key = profileKey('stoppedTold', profile.id);
    const since = await stopped(now, profile.id);
    if (since === null && getSetting(key)) setSetting(key, '');
    if (since === null || getSetting(key) || !alerts.some((p) => p.id === profile.id)) continue;
    const chatId = chatOf(profile)!;
    const here = await Promise.all(alerts.filter((p) => chatOf(p) === chatId).map((p) => stopped(now, p.id)));
    const who = here.includes(null) ? whose(profile) : '';
    if (chatId !== warnings && !told.has(chatId + who)) {
      try {
        await sendTelegram(who + stoppedMessage(ago(now - since), warnings !== undefined), undefined, chatId);
      } catch (err) {
        log('[health] stopped:', err instanceof Error ? err.message : err);
        continue;
      }
      told.add(chatId + who);
    }
    setSetting(key, new Date(now).toISOString());
  }
}

/**
 * Monday's summary of the past week, for each profile with alerts on (at the digest hour, else at 9; the days after
 * when the computer was off). It is about the job search, so it goes to the job seeker's channel: technical problems
 * are left out, only whether the radar works.
 */
export async function sendWeekly(now = new Date()): Promise<void> {
  const today = localDay(now);
  const monday = mondayOf(today);
  for (const profile of alertsOn()) {
    if (today === monday && localHour(now) < (profile.notify.digestHour ?? 9)) continue;
    // Sent this week already, or the alerts were still off on Monday
    const enabledAt = getSetting(profileKey('notifyEnabledAt', profile.id));
    if (getSetting(profileKey('weekly', profile.id)) === monday || (enabledAt && localDay(new Date(enabledAt)) > monday)) continue;
    const since = new Date(now.getTime() - 7 * 24 * HOUR).toISOString();
    const w = weekStats(profile.id, since, profile.notify.minScore, TRUST_MIN);
    const days = followUpDays(profile);
    const due = days > 0 ? followUpsDue(profile.id, new Date(now.getTime() - days * 24 * HOUR).toISOString()).length : 0;
    const stop = await stopped(now.getTime(), profile.id);
    // Without any AI (#225) no posting has a score: «adatti» would say 0 every week
    const noAi = withoutAi([profile.id], await aiSetup()).length > 0;
    const lines = [
      `📊 <b>La settimana di Job Radar${listProfiles().length > 1 ? ` · ${esc(profile.name)}` : ''}</b>`,
      noAi ? `Annunci trovati: ${w.seen}` : `Annunci trovati: ${w.seen}, adatti: ${w.good}`,
      `Salvati da rivedere: ${w.saved}`,
      `Candidature inviate: ${w.applied} · in attesa di risposta: ${w.waiting} · colloqui o proposte: ${w.interviews}`,
      ...(due ? [`⏰ Da sollecitare: ${due}`] : []),
      stop === null ? cloudStopped(profile.id) ?? '✅ Il radar funziona.' : stoppedMessage(ago(now.getTime() - stop), warnChat() !== undefined),
      // A newer Job Radar, here only when there is no technical warnings chat to tell it (often: one person's install)
      ...(warnChat() ? [] : [weeklyUpdateLine()].filter((l) => l !== undefined)),
    ];
    try {
      await sendTelegram(lines.join('\n'), undefined, chatOf(profile));
      setSetting(profileKey('weekly', profile.id), monday);
    } catch (err) {
      log('[health] weekly:', err instanceof Error ? err.message : err);
    }
  }
}

// ---- signs of life: a quiet day is told, and so is the time Job Radar was off -----------------

/** The last health check: when the app starts again, the time since it is the time it was off */
const ALIVE_KEY = 'aliveAt';
/** A stretch off ({ from, to } in ms) not told on Telegram yet */
const OFF_KEY = 'offPeriod';
/** Off (computer off or asleep) for longer than this: told when it starts again */
const OFF_TELL_MS = 6 * HOUR;

function pendingOff(): { from: number; to: number } | null {
  try {
    const off = JSON.parse(getSetting(OFF_KEY) || 'null') as { from?: unknown; to?: unknown } | null;
    return off && typeof off.from === 'number' && typeof off.to === 'number' ? { from: off.from, to: off.to } : null;
  } catch {
    return null;
  }
}

/**
 * At startup, or when the computer wakes up: was Job Radar off for long, since its last health check? The stretch is kept
 * until it is told (joined to one not told yet), and now counts as alive.
 */
export function noteStart(now = Date.now()): void {
  const alive = Date.parse(getSetting(ALIVE_KEY) ?? '');
  startedAt = now;
  aliveBefore = Number.isFinite(alive) ? alive : now;
  if (Number.isFinite(alive) && now - alive > OFF_TELL_MS) {
    setSetting(OFF_KEY, JSON.stringify({ from: pendingOff()?.from ?? alive, to: now }));
  }
  setSetting(ALIVE_KEY, new Date(now).toISOString());
}

/**
 * The time Job Radar was off, told once in the technical warnings chat and on each job seeker's channel: their
 * postings of those hours may be missing, and a day without messages would otherwise look like a quiet day.
 * Not told when Telegram isn't set up; tried again at the next check when no chat got it (Telegram unreachable), not when
 * one refuses (the bot blocked): the others would hear it every time.
 */
export async function tellOffPeriod(): Promise<void> {
  const off = pendingOff();
  if (!off) return;
  const chats = new Set([warnChat(), ...alertsOn().map(chatOf)].filter((c): c is string => Boolean(c)));
  let failed = 0;
  for (const chatId of chats) {
    try {
      await sendTelegram(offMessage(off.from, off.to), undefined, chatId);
    } catch (err) {
      failed++;
      log('[health] off period:', err instanceof Error ? err.message : err);
    }
  }
  if (!failed || failed < chats.size) setSetting(OFF_KEY, '');
}

/**
 * From QUIET_DAY_HOUR, each profile getting a message per job that got none since midnight is told the day
 * was quiet, once (profiles with a daily summary get that line in it). Not while the radar is stopped: the
 * line says it works. Not for a profile with no AI (#225): it gets no message per job to miss.
 */
export async function sendQuietDay(now = new Date()): Promise<void> {
  if (localHour(now) < QUIET_DAY_HOUR) return;
  const today = localDay(now);
  const setup = await aiSetup();
  for (const profile of alertsOn()) {
    const key = profileKey('quietDay', profile.id);
    if (profile.notify.digestHour !== undefined || getSetting(key) === today) continue;
    // Without any AI (#225) postings reach Telegram only in the daily summary: a profile without one hears nothing
    if (withoutAi([profile.id], setup).length) continue;
    if (getSetting(profileKey('stoppedTold', profile.id))) continue;
    if (alertsSentSince(profile.id, localMidnight(now).toISOString()) > 0) continue;
    try {
      const read = jobsSince(new Date(now.getTime() - 24 * HOUR).toISOString());
      await sendTelegram(whose(profile) + (cloudStopped(profile.id) ?? quietDayMessage(read, profile.notify.minScore)), undefined, chatOf(profile));
      setSetting(key, today);
    } catch (err) {
      log('[health] quiet day:', err instanceof Error ? err.message : err);
    }
  }
}

export function startHealth(): void {
  noteStart();
  // (kept here: ALIVE_KEY can't be written on a full disk, and that isn't being asleep)
  let last = Date.now();
  const tick = async () => {
    const asleep = Date.now() - last > OFF_TELL_MS;
    last = Date.now();
    try {
      // Asleep with the computer since the last check: as a start, so the time off is told and the sources get to search first
      if (asleep) noteStart();
      else setSetting(ALIVE_KEY, new Date().toISOString());
      await checkTelegram();
      await tellOffPeriod();
      // Before the problems: it reads DeepSeek's credits, and a finished one is told here, not as a key that stopped
      await tellAiSpend(warnChat(), listProfiles());
      await sendWarnings();
      tickNotifications(currentProblems(Date.now(), await aiSetup()), listProfiles());
      await tellStopped();
      await sendWeekly();
      await tellUpdate(warnChat());
      await sendQuietDay();
      broadcast('status', {});
    } catch (err) {
      log('[health]', err instanceof Error ? err.message : err);
    }
  };
  setTimeout(() => void tick(), 2 * MIN);
  setInterval(() => void tick(), 15 * MIN);
}
