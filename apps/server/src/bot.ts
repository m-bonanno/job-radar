import { dayAndTime } from '../../../shared/interview.ts';
import { DIGEST_NO_AI_MAX, reasonsFor, RESEND_MAX, SNOOZE_DAYS, STAR_LABEL, STARS, TRUST_MIN } from '../../../shared/rules.ts';
import type { AppStage, Match, TelegramChat, UserState } from '../../../shared/types.ts';
import { anotherInterview, followUpDays, sendFollowUps, sendInterviewNews } from './applications.ts';
import {
  alertCandidates, bestScored, buttonsMessage, getMatch, getSetting, jobsSince, markNotified, matchAtRow, profileKey, putOffFollowUp, removeRating,
  saveRating, setAppStage, setSetting, setUserState, unscoredCandidates, waitAfterInterview,
} from './db.ts';
import { broadcast } from './events.ts';
import { buttonRef, refFits } from './refs.ts';
import { commandReply, linkPending } from './telegramLink.ts';
import { homeCoords } from './geo.ts';
import { askDay, goneOn, nextInterview, whenPressed } from './interviewButtons.ts';
import { log } from './log.ts';
import { quietDayMessage, unscoredDigestMessage, type WhenAction } from './messages.ts';
import { aiSetup } from './models.ts';
import { forgetAnswered } from './notifications.ts';
import { cloudStopped, withoutAi } from './scorer.ts';
import { ratingsChanged, userStateChanged } from './taste.ts';
import { getProfile, listProfiles } from './profiles.ts';
import { dayPlus, localAt, localDay, localHour } from './time.ts';
import { telegramChatId, telegramToken, telegramWarnChatId } from './settings.ts';
import {
  botCall, chatOf, digestMessage, editMessage, esc, jobKeyboard, jobMessage, messageExists, sendTelegram, setKeyboard, telegramReady,
  type ButtonAction, type Keyboard,
} from './telegram.ts';
import type { Profile } from './types.ts';

// The Telegram side that talks back: buttons under each job (Salva, Non mi interessa, Ho inviato la candidatura,
// Colloquio fissato, the stars of «Ti piace?») read with long polling (getUpdates: no public address needed), the daily
// summary for profiles that want one instead of a message per job, and the reminders of applications and their interviews.
// A button press only tells which button on which message; in a private chat, only /start <code> and /stop are
// read (telegramLink.ts): nothing else is read from Telegram.

export const notifyKey = (profileId: string) => profileKey('notifyEnabledAt', profileId);
export const digestKey = (profileId: string) => profileKey('digestSentOn', profileId);

/** Whose a line is, in front of it on a chat that gets the messages of more than one person ('' on a person's own) */
export const whose = (profile: Profile): string =>
  (listProfiles().filter((p) => p.notify.telegram && chatOf(p) === chatOf(profile)).length > 1 ? `<b>${esc(profile.name)}</b> · ` : '');

/**
 * Would this match go to Telegram now (on its own or in the next summary)? `noAi`: the profile has no AI at all
 * (#225), so a posting that passed its rules and waits for a score that won't come goes in the daily summary instead
 */
export function alertWanted(match: Match | undefined, profile: Profile, noAi = false): match is Match {
  if (!profile.notify.telegram || !telegramReady(profile)) return false;
  const enabledAt = getSetting(notifyKey(profile.id));
  if (!enabledAt || !match) return false;
  if (noAi ? match.status !== 'pending' : match.status !== 'scored' || match.score === null) return false;
  // Only jobs discovered after alerts were switched on: no flood of old postings
  if (match.firstSeenAt < enabledAt || match.notifiedAt || match.userState !== 'new') return false;
  if (!noAi && match.score! < profile.notify.minScore) return false;
  if (!noAi && match.trust !== null && match.trust < TRUST_MIN) return false; // looks like fluff or a scam
  if (match.postedAt && Date.now() - Date.parse(match.postedAt) > 4 * 86_400_000) return false;
  return true;
}

// ---- buttons -----------------------------------------------------------------------------


function keyboardFor(m: Match): Keyboard | undefined {
  const ref = buttonRef(m.jobId, m.profileId);
  return ref ? jobKeyboard(ref, m.userState, m.rating?.stars ?? null) : undefined;
}

/** The keyboard a job's message should have now, when it has its own buttons */
export function currentKeyboard(m: Match): Keyboard | undefined {
  return buttonsMessage(m.jobId, m.profileId) !== undefined ? keyboardFor(m) : undefined;
}

/** Messages that left but couldn't be remembered (the disk filled up meanwhile): the next try only does that */
const unmarked = new Map<string, number>();

/** Send one job to the channel with its buttons, and remember the message */
export async function sendJobAlert(m: Match, profile: Profile): Promise<void> {
  const keyboard = keyboardFor(m);
  const key = `${profile.id} ${m.jobId}`;
  const id = unmarked.get(key) ?? await sendTelegram(jobMessage(m, profile), keyboard, chatOf(profile));
  unmarked.set(key, id);
  markNotified(m.jobId, profile.id, id, keyboard !== undefined);
  unmarked.delete(key);
}

// Sending jobs again (e.g. after the channel was cleaned up). The bot can't read the channel, so the best recent
// jobs are resent whether or not they were sent before. One resend at a time: they run in the background and
// would otherwise interleave.
let resendRunning = false;

/**
 * Send one job (`jobId`), or the best ones of the last `days` days (at most `limit`), to the profile's channel
 * again, skipping those whose message is still there. `days` and `limit` come as the request sent them and are
 * kept within 1–14 and RESEND_MAX here. Answers at once with how many go out (sendTelegram spaces the messages a
 * few seconds apart, in the background); 'busy' while another resend runs, 'not-found' for an unknown job.
 */
export async function resendJobs(
  profile: Profile, req: { jobId?: string; days?: unknown; limit?: unknown },
): Promise<{ count: number; alreadyThere: number } | 'busy' | 'not-found'> {
  if (resendRunning) return 'busy';
  resendRunning = true;
  let toSend: Match[];
  let alreadyThere = 0;
  try {
    const days = Math.min(Math.max(Number(req.days) || 3, 1), 14);
    const limit = Math.min(Math.max(Number(req.limit) || RESEND_MAX, 1), RESEND_MAX);
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const picked = req.jobId
      ? [getMatch(req.jobId, profile.id)].filter((m) => m !== undefined)
      // best one last, so it ends up at the bottom of the channel
      : bestScored(profile.id, since, profile.notify.minScore, TRUST_MIN, limit).reverse();
    if (req.jobId && picked.length === 0) {
      resendRunning = false;
      return 'not-found';
    }

    // Skip jobs whose message is still in the channel. Jobs sent before message ids were
    // stored can't be checked and are sent again.
    toSend = [];
    for (const m of picked) {
      if (m.telegramMessageId && (await messageExists(m.telegramMessageId, currentKeyboard(m), chatOf(profile))) !== false) alreadyThere++;
      else toSend.push(m);
    }
  } catch (err) {
    resendRunning = false;
    throw err;
  }

  void (async () => {
    for (const m of toSend) {
      try {
        await sendJobAlert(m, profile);
        broadcast('match', getMatch(m.jobId, profile.id));
      } catch (err) {
        log('[telegram]', err instanceof Error ? err.message : err);
      }
    }
  })().finally(() => {
    resendRunning = false;
  });
  return { count: toSend.length, alreadyThere };
}

/** The job's state changed (in the UI or by a button): show it on its Telegram buttons */
export async function syncButtons(jobId: string, profileId: string): Promise<void> {
  const messageId = buttonsMessage(jobId, profileId);
  const profile = getProfile(profileId);
  const m = messageId === undefined || !profile || !telegramReady(profile) ? undefined : getMatch(jobId, profileId);
  const keyboard = m && keyboardFor(m);
  if (!keyboard || messageId === undefined || !profile) return;
  try {
    await setKeyboard(messageId, keyboard, chatOf(profile));
  } catch (err) {
    log('[telegram] buttons:', err instanceof Error ? err.message : err);
  }
}

const ACTION_STATE: Partial<Record<ButtonAction, UserState>> = { s: 'saved', h: 'hidden', a: 'applied', n: 'new' };
type StarAction = `${(typeof STARS)[number]}`;
const isStars = (a: ButtonAction): a is StarAction => /^[1-5]$/.test(a);
const isWhen = (a: ButtonAction | WhenAction): a is WhenAction => /^[bdtm]$/.test(a);
const ACTION_REPLY: Record<Exclude<ButtonAction, StarAction>, string> = {
  s: 'Salvato in Job Radar ✅',
  h: 'Nascosto: non lo vedrai più tra gli annunci da vedere',
  a: 'Candidatura segnata: la trovi in Job Radar → Candidature',
  n: 'Rimesso tra gli annunci da vedere',
  i: 'Candidatura già segnata: aggiorna lo stato in Job Radar → Candidature',
  r: 'Segnato: ti hanno risposto 👍',
  c: 'Colloquio fissato, in bocca al lupo! 🍀 Che giorno è? Rispondi in fondo alla chat',
  x: 'Segnato: non è andata. Avanti con le prossime 💪',
  l: `Va bene: te lo ricordo tra ${SNOOZE_DAYS} giorni`,
  o: 'Segnato: proposta di lavoro. Complimenti! 🎉',
  w: 'Segnato: aspetti una risposta',
};
/** Buttons of a posting applied to, of a follow-up reminder and of the question after an interview: the application's new stage */
const ACTION_STAGE: Partial<Record<ButtonAction, AppStage>> = { r: 'reply', c: 'interview', x: 'no', o: 'offer' };

export interface CallbackQuery {
  id: string;
  data?: string;
  message?: { message_id: number; chat: { id: number; username?: string } };
}

/** Is this a channel Job Radar writes to (the one in Impostazioni or a profile's own)? Ids are numbers or @usernames */
function ourChat(chat: { id: number; username?: string }): boolean {
  const targets = [telegramChatId(), ...listProfiles().map((p) => p.notify.chatId)].filter((t): t is string => Boolean(t));
  return targets.some((raw) => {
    const target = raw.trim();
    return target.startsWith('@') ? chat.username?.toLowerCase() === target.slice(1).toLowerCase() : String(chat.id) === target;
  });
}

/**
 * A star pressed under a job: the same rating as one given on the page, keeping its chips that still fit the stars
 * and its note; pressing the stars already given takes them back. Returns what Telegram shows, undefined when the
 * job is gone.
 */
export function rateFromTelegram(jobId: string, profileId: string, stars: number): string | undefined {
  const m = getMatch(jobId, profileId);
  if (!m) return undefined;
  const takenBack = m.rating?.stars === stars;
  if (takenBack) {
    removeRating(profileId, jobId);
  } else {
    const fit = reasonsFor(stars);
    saveRating(m, { stars, reasons: (m.rating?.reasons ?? []).filter((r) => fit.includes(r)), note: m.rating?.note ?? '' });
  }
  broadcast('match', getMatch(jobId, profileId));
  ratingsChanged(profileId);
  if (takenBack) return 'Voto tolto';
  const label = STAR_LABEL[stars as (typeof STARS)[number]];
  return `Voto salvato: ${stars} ${stars === 1 ? 'stella' : 'stelle'} su 5 («${label}»). Il perché puoi aggiungerlo in Job Radar.`;
}

/** A button pressed under a message of ours (exported for the tests) */
export async function onButton(q: CallbackQuery, now = Date.now()): Promise<void> {
  const answer = (text?: string) => botCall('answerCallbackQuery', { callback_query_id: q.id, text }, { chat: false });
  const parts = /^jr:([shanircxlow1-5bdtm]):(\d+):([0-9a-f]{6})(?::(\d{4}-\d\d-\d\d(?:T\d\d:\d\d)?|place|online|phone))?$/.exec(q.data ?? '');
  if (!parts || !q.message || !ourChat(q.message.chat)) {
    await answer('Pulsante non riconosciuto');
    return;
  }
  const [, action, row, check, chosen = ''] = parts as unknown as [string, ButtonAction | WhenAction, string, string, string?];
  const at = matchAtRow(Number(row));
  if (!at || !refFits(check, at)) {
    await answer('Questo annuncio non è più in Job Radar');
    return;
  }
  const chatId = String(q.message.chat.id);
  const messageId = q.message.message_id;
  const noButtons = { inline_keyboard: [] };
  if (isWhen(action)) {
    const { said, message, saved } = whenPressed(at.jobId, getProfile(at.profileId)!, `${row}:${check}`, action, chosen, now);
    if (saved) broadcast('match', getMatch(at.jobId, at.profileId));
    await answer(said);
    await (message ? editMessage(messageId, message.html, message.keyboard, chatId) : setKeyboard(messageId, noButtons, chatId));
    return;
  }
  if (isStars(action)) {
    const said = rateFromTelegram(at.jobId, at.profileId, Number(action));
    await answer(said ?? 'Questo annuncio non è più in Job Radar');
    if (!said) return;
  } else {
    const state = ACTION_STATE[action];
    const stage = ACTION_STAGE[action];
    if (state) {
      setUserState(at.jobId, at.profileId, state);
      // Hidden from Telegram: a weak low rating too
      userStateChanged(getMatch(at.jobId, at.profileId));
    }
    // Under an old message, an answer that would stop the reminders of an interview fixed since, or take back an offer (#377)
    const before = getMatch(at.jobId, at.profileId);
    const was = before?.application?.stage ?? '';
    const old = action === 'w' ? !waitAfterInterview(at.jobId, at.profileId, Math.max(1, followUpDays(getProfile(at.profileId)!)))
      : action === 'l' ? !putOffFollowUp(at.jobId, at.profileId, SNOOZE_DAYS)
      : stage !== undefined && (before?.userState !== 'applied'
        || (action === 'r' && ['interview', 'offer'].includes(was)) || (action === 'c' && was === 'offer'));
    // The stage it already has changes nothing: an interview still without an answer keeps its question until the next is dated
    if (stage && !old && stage !== was) {
      setAppStage(at.jobId, at.profileId, stage);
      if (action === 'c') anotherInterview(at.jobId, at.profileId, now);
    }
    const m = getMatch(at.jobId, at.profileId);
    if (action !== 'i') {
      forgetAnswered(m);
      broadcast('match', m);
    }
    const asks = action === 'c' && !old;
    const fixed = asks ? nextInterview(m, now) : null;
    await answer(old ? goneOn(m) : fixed ? `Colloquio già segnato: ${dayAndTime(fixed)}` : ACTION_REPLY[action]);
    if (asks && m && !fixed) {
      const { html, keyboard } = askDay(m, getProfile(at.profileId)!, `${row}:${check}`, now);
      await sendTelegram(html, keyboard, chatId);
    }
    // A reminder's buttons go away once answered; a job's buttons show where it stands now
    if ((stage || action === 'l' || action === 'w') && messageId !== buttonsMessage(at.jobId, at.profileId)) {
      await setKeyboard(messageId, noButtons, chatId);
      return;
    }
  }
  const m = getMatch(at.jobId, at.profileId);
  const keyboard = m && keyboardFor(m);
  if (keyboard) await setKeyboard(messageId, keyboard, chatId);
}

/** /start <code> or /stop in a private chat with the bot (telegramLink.ts): the answer, and Profilo is told */
export async function onCommand(chatId: number, text: string, now = Date.now()): Promise<void> {
  const reply = commandReply(text, String(chatId), now, await aiSetup());
  if (!reply) return;
  for (const p of reply.changed) broadcast('profile', { profileId: p.id });
  if (reply.changed.length) log(`[telegram] a private chat was ${text.trim().startsWith('/stop') ? 'unlinked' : 'linked'} (${reply.changed.length} profile(s))`);
  await sendTelegram(reply.html, undefined, String(chatId));
}

/**
 * Of the presses read in one go, those to run: with the computer off a button shows nothing, so one presses it again (a
 * star given twice would be taken back) or, under a reminder, puts the answer right: its last one counts. A message's
 * stars, answers and other buttons are looked at apart
 */
export function pressesToRun(presses: CallbackQuery[]): CallbackQuery[] {
  const next = new Map<string, string | undefined>();
  return presses.toReversed().filter(({ data, message }) => {
    const answer = /^jr:[rcxlow]:/.test(data ?? '');
    const star = /^jr:[1-5]:/.test(data ?? '');
    const row = [message?.chat.id, message?.message_id, answer, star].join();
    const counts = !next.has(row) || (!answer && next.get(row) !== data);
    next.set(row, data);
    return counts;
  }).toReversed();
}

/** Why the buttons don't work right now (Italian, for the status), if they don't */
let buttonsProblem: string | undefined;
export const buttonsNote = () => buttonsProblem;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

// Channels and groups the bot was added to, and private chats with it, seen in its updates: Settings offers
// them, so nobody has to find a private channel's "-100…" number (or their own user id) by hand
interface SeenChat { id: string; title: string; type: string }
const SEEN_KEY = 'telegram:seenChats';
type ChatRef = { id: number; title?: string; type?: string; username?: string; first_name?: string };
function stored(): SeenChat[] {
  try {
    return JSON.parse(getSetting(SEEN_KEY) ?? '[]') as SeenChat[];
  } catch {
    return []; // start over
  }
}
/** Keep a chat the bot saw (the most recent 8) */
export function remember(chat: ChatRef | undefined): void {
  if (!chat || !['channel', 'group', 'supergroup', 'private'].includes(chat.type ?? '')) return;
  const title = chat.title ?? chat.first_name ?? (chat.username ? `@${chat.username}` : String(chat.id));
  const entry = { id: String(chat.id), title, type: chat.type! };
  setSetting(SEEN_KEY, JSON.stringify([entry, ...stored().filter((c) => c.id !== entry.id)].slice(0, 8)));
}

/** When Impostazioni last asked for the chats: meanwhile the bot reads its updates, to find new ones */
let chatsWantedAt = 0;

/**
 * The chats seen, marking the channel set in Impostazioni and the chat for technical warnings: the UI names
 * them by their title, never by their id
 */
export function seenChats(now = Date.now()): TelegramChat[] {
  chatsWantedAt = now;
  const current = telegramChatId()?.trim();
  const warnings = telegramWarnChatId();
  return stored().map((c) => ({ ...c, current: c.id === current, warnings: c.id === warnings }));
}

/**
 * Read the bot's updates for as long as the server runs: button presses while some profile has alerts on,
 * and, while the channel isn't set yet or Impostazioni looks for chats, the chats the bot is added to or
 * written in
 */
async function pollButtons(): Promise<never> {
  let offset = 0;
  for (;;) {
    const looking = !telegramChatId() || Date.now() - chatsWantedAt < 5 * 60_000 || linkPending();
    if (!telegramToken() || (!looking && !listProfiles().some((p) => p.notify.telegram && telegramReady(p)))) {
      buttonsProblem = undefined;
      await sleep(60_000);
      continue;
    }
    try {
      const r = await botCall<{
        update_id: number;
        callback_query?: CallbackQuery;
        my_chat_member?: { chat: ChatRef };
        channel_post?: { chat: ChatRef };
        message?: { chat: ChatRef; text?: string };
      }[]>(
        'getUpdates',
        { offset, timeout: 50 },
        { chat: false, timeoutMs: 65_000 },
      );
      if (!r.ok) {
        const conflict = r.error_code === 409;
        const problem = conflict
          ? /webhook/i.test(r.description ?? '')
            ? 'il bot ha un webhook impostato da un altro programma'
            : 'un altro programma sta leggendo i messaggi dello stesso bot (usa un bot solo per Job Radar)'
          : `Telegram risponde «${r.description ?? r.error_code}»`;
        if (problem !== buttonsProblem) log('[telegram] buttons off:', problem);
        buttonsProblem = problem;
        await sleep(conflict ? 5 * 60_000 : 60_000);
        continue;
      }
      buttonsProblem = undefined;
      const toRun = new Set(pressesToRun((r.result ?? []).flatMap((u) => u.callback_query ?? [])));
      for (const u of r.result ?? []) {
        offset = u.update_id + 1;
        remember(u.my_chat_member?.chat ?? u.channel_post?.chat ?? u.message?.chat);
        if (u.callback_query && toRun.has(u.callback_query)) await onButton(u.callback_query).catch((err) => log('[telegram] button:', err));
        // In a private chat, /start <code> and /stop only: any other text is neither answered nor kept
        const m = u.message;
        if (m?.text && m.chat.type === 'private') await onCommand(m.chat.id, m.text).catch((err) => log('[telegram] command:', err));
      }
    } catch (err) {
      log('[telegram] updates:', err instanceof Error ? err.message : err);
      await sleep(30_000);
    }
  }
}

// ---- daily summary and reminders -----------------------------------------------------------


/**
 * The daily summary of one profile, once a day from its hour on; one missed with the computer off goes out when it is on
 * again, until the next one's hour. True when one was sent
 */
export async function sendDigest(profile: Profile, now = new Date()): Promise<boolean> {
  const hour = profile.notify.digestHour;
  if (hour === undefined || !profile.notify.telegram || !telegramReady(profile)) return false;
  const today = localDay(now);
  const day = localHour(now) < hour ? dayPlus(today, -1) : today;
  const last = getSetting(digestKey(profile.id));
  const enabledAt = getSetting(notifyKey(profile.id));
  // Sent for that day, or for today (the hour was moved on since), or the alerts were still off that day
  if (last === day || last === today || (enabledAt && localDay(new Date(enabledAt)) > day)) return false;
  const noAi = withoutAi([profile.id], await aiSetup()).length > 0;
  let jobs: Match[];
  let sent: Match[];
  let text: string;
  if (noAi) {
    // No AI at all (#225): the postings since the last summary's hour (a day at least) that passed the profile's rules, the
    // nearest first (with a home) or the newest, a few of them: unsorted by fit, a long list would be read by nobody
    const from = new Date(Math.min(now.getTime() - 86_400_000, localAt(last || day, hour).getTime())).toISOString();
    const near = homeCoords(profile) !== null;
    jobs = enabledAt
      ? unscoredCandidates(profile.id, enabledAt > from ? enabledAt : from, near).filter((m) => alertWanted(m, profile, true)) : [];
    sent = jobs.slice(0, DIGEST_NO_AI_MAX); // the others stay in «Da vedere», not marked as sent
    text = unscoredDigestMessage(jobs, profile, near);
  } else {
    // Every job not sent yet since alerts were switched on (however many postings the profile has), best first
    jobs = enabledAt ? alertCandidates(profile.id, enabledAt, profile.notify.minScore).filter((m) => alertWanted(m, profile)) : [];
    sent = jobs;
    text = digestMessage(jobs, profile);
  }
  if (jobs.length) {
    const id = await sendTelegram(text, undefined, chatOf(profile));
    for (const m of sent) markNotified(m.jobId, profile.id, id);
    broadcast('jobs', { profileId: profile.id });
  } else if (!getSetting(profileKey('stoppedTold', profile.id))) {
    // Nothing new is said too, on the day itself: silence would look the same as a radar that stopped (unless it did, and
    // was told)
    const read = jobsSince(new Date(Date.now() - 86_400_000).toISOString());
    const line = cloudStopped(profile.id) ?? (day === today ? quietDayMessage(read, profile.notify.minScore, noAi) : undefined);
    if (line) await sendTelegram(whose(profile) + line, undefined, chatOf(profile));
  }
  setSetting(digestKey(profile.id), day);
  return jobs.length > 0;
}

let scheduling = false;
export async function runSchedules(): Promise<void> {
  // One round at a time: a slow one (Telegram asking to wait) has not marked yet what it is sending
  if (scheduling) return;
  scheduling = true;
  try {
    for (const profile of listProfiles()) {
      // The interviews first, and each on its own: they can't wait for a summary that fails
      for (const send of [sendInterviewNews, sendDigest, sendFollowUps]) {
        await send(profile).catch((err) => log('[telegram] schedule:', err instanceof Error ? err.message : err));
      }
    }
  } finally {
    scheduling = false;
  }
}

/**
 * A profile with Telegram on but without the day its alerts began gets it: one put back after being deleted
 * (profileImport.ts) lost it with its rows, and without it no alert would go (alertWanted)
 */
export function markAlerts(): void {
  for (const { id, notify } of listProfiles()) {
    if (notify.telegram && !getSetting(notifyKey(id))) setSetting(notifyKey(id), new Date().toISOString());
  }
}

let started = false;
export function startBot(): void {
  if (started) return;
  markAlerts();
  started = true;
  void pollButtons();
  setInterval(() => void runSchedules(), 5 * 60_000);
  setTimeout(() => void runSchedules(), 30_000);
}
