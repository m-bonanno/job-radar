import { checkRoom } from './db.ts';
import { noteBot, telegramChatId, telegramToken } from './settings.ts';
import { RESEND_SPACING_S } from '../../../shared/rules.ts';
import type { Keyboard } from './messages.ts';
import { PlainError } from './plainError.ts';

export { digestMessage, esc, jobKeyboard, jobMessage, link, type ButtonAction, type Keyboard } from './messages.ts';

// Telegram Bot API (https://core.telegram.org/bots/api): messages to the channel, with buttons
// under each job; the presses come back through bot.ts.

export const telegramConfigured = () => Boolean(telegramToken() && telegramChatId());

/** The channel a profile's messages go to: its own, else the one set in Impostazioni */
export const chatOf = (profile: { notify: { chatId?: string } }): string | undefined => profile.notify.chatId ?? telegramChatId();

/** Can this profile get messages (a bot and a channel for it)? */
export const telegramReady = (profile: { notify: { chatId?: string } }) => Boolean(telegramToken() && chatOf(profile));

interface BotReply<T> {
  ok: boolean;
  result?: T;
  description?: string;
  error_code?: number;
  parameters?: { retry_after?: number };
}

/**
 * One Bot API call to a channel (`chatId`, else the one in Impostazioni); `chat: false` for methods that
 * don't take one (getUpdates, answerCallbackQuery, getMe)
 */
export async function botCall<T>(
  method: string,
  params: Record<string, unknown>,
  opts: { chat?: boolean; chatId?: string; timeoutMs?: number; token?: string } = {},
): Promise<BotReply<T>> {
  const chatId = opts.chatId ?? telegramChatId();
  // A token to check before it is saved (askBot), else the one in use
  const token = opts.token ?? telegramToken();
  // Calls that don't write to a channel only need the token
  if (!token || (opts.chat !== false && !chatId)) {
    throw new PlainError('Telegram non è impostato: servono il token del bot e l\'ID del canale in Impostazioni → Telegram.');
  }
  // Only a token and a method made of plain characters go into the address (no «/», «?», «@» or «.»), so nothing typed
  // in Impostazioni can change where the request goes; settings.ts checks the token's full shape before saving it
  if (!/^[A-Za-z0-9_:-]+$/.test(token) || !/^[A-Za-z]+$/.test(method)) throw new PlainError('Il token Telegram non sembra valido.');
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
    body: JSON.stringify(opts.chat === false ? params : { chat_id: chatId, ...params }),
  });
  return (await res.json().catch(() => ({ ok: false, description: `HTTP ${res.status}`, error_code: res.status }))) as BotReply<T>;
}

/**
 * Telegram's answer about a bot token (getMe): its @username, or why not. `reached`: Telegram answered (not a network
 * failure); `refused`: it said the token is wrong (401, or 404 for one it can't read)
 */
export type BotCheck = { ok: true; name: string } | { ok: false; reached: boolean; refused: boolean; detail: string };

/**
 * Asks Telegram who the bot of `token` is (the one in use by default), and remembers the answer for Impostazioni's
 * line «Collegato al bot @nome» (settings.ts noteBot): on saving a token, every 15 minutes (health.ts), for a link
 */
export async function askBot(token = telegramToken()): Promise<BotCheck> {
  if (!token) return { ok: false, reached: false, refused: false, detail: 'no token' };
  try {
    const r = await botCall<{ username?: string }>('getMe', {}, { chat: false, token, timeoutMs: 10_000 });
    if (r.ok && r.result?.username) {
      noteBot(token, r.result.username);
      return { ok: true, name: r.result.username };
    }
    const refused = r.error_code === 401 || r.error_code === 404;
    // A token typed to replace the one in use and turned down isn't saved: the bot in use keeps its name
    if (refused && token === telegramToken()) noteBot(token, null);
    return { ok: false, reached: true, refused, detail: String(r.description ?? r.error_code ?? 'getMe') };
  } catch (err) {
    return { ok: false, reached: false, refused: false, detail: err instanceof Error ? err.message : String(err) };
  }
}

// Every message (alerts, resends, tests) goes through one queue: at least RESEND_SPACING_S
// seconds apart, so the channel stays well under Telegram's ~20 messages per minute.
let queue: Promise<unknown> = Promise.resolve();
let lastSentAt = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

// A text cut in the middle of an emoji is made whole: Telegram refuses half of one
const htmlText = (html: string) => ({ text: html.toWellFormed(), parse_mode: 'HTML', link_preview_options: { is_disabled: true } });

/**
 * Send an HTML message to a channel (`chatId`, else the one in Impostazioni), with buttons if given; returns its id.
 * A text given as a function is written when the message leaves: what it tells may change while it waits its turn
 */
export function sendTelegram(html: string | (() => string), keyboard?: Keyboard, chatId?: string): Promise<number> {
  const send = async (): Promise<number> => {
    await sleep(lastSentAt + RESEND_SPACING_S * 1000 - Date.now());
    checkRoom();
    try {
      const params = () => ({ ...htmlText(typeof html === 'string' ? html : html()), ...(keyboard && { reply_markup: keyboard }) });
      let r = await botCall<{ message_id: number }>('sendMessage', params(), { chatId });
      // Too many requests: Telegram says how long to wait; wait (up to a minute) and retry once
      const retryAfter = r.parameters?.retry_after;
      if (!r.ok && r.error_code === 429 && retryAfter !== undefined && retryAfter <= 60) {
        await sleep(retryAfter * 1000 + 500);
        r = await botCall<{ message_id: number }>('sendMessage', params(), { chatId });
      }
      if (!r.ok || !r.result) throw new Error(`Telegram: ${r.description ?? 'errore sconosciuto'}`);
      return r.result.message_id;
    } finally {
      lastSentAt = Date.now();
    }
  };
  const result = queue.then(send, send);
  queue = result.catch(() => undefined);
  return result;
}

/**
 * Is a message the bot sent still in the channel? Bots can't read channel history, so we
 * ask Telegram to set the keyboard the message already has (`keyboard`, none by default):
 * nothing changes, and the error says whether the message exists ("not modified") or was
 * deleted ("not found"). Returns undefined when the answer is unclear.
 */
export async function messageExists(messageId: number, keyboard: Keyboard = { inline_keyboard: [] }, chatId?: string): Promise<boolean | undefined> {
  const r = await botCall('editMessageReplyMarkup', { message_id: messageId, reply_markup: keyboard }, { chatId });
  const d = r.description ?? '';
  if (/not modified/i.test(d) || r.ok) return true;
  if (/not found/i.test(d)) return false;
  return undefined;
}

/** Write a message of ours again, with its buttons */
export const editMessage = (messageId: number, html: string, keyboard: Keyboard, chatId?: string): Promise<unknown> =>
  botCall('editMessageText', { message_id: messageId, ...htmlText(html), reply_markup: keyboard }, { chatId });

/** Replace the buttons under a message; false when Telegram refuses (deleted message…) */
export async function setKeyboard(messageId: number, keyboard: Keyboard, chatId?: string): Promise<boolean> {
  const r = await botCall('editMessageReplyMarkup', { message_id: messageId, reply_markup: keyboard }, { chatId });
  return r.ok || /not modified/i.test(r.description ?? '');
}
