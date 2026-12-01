import { telegramChatId, telegramToken } from './settings.ts';
import { RESEND_SPACING_S, jobMapsUrl, personalize, SCORE_LABEL, scoreLevel, TRUST_ADJECTIVE, trustLevel } from '../../../shared/rules.ts';
import type { MatchView } from './db.ts';
import type { Profile } from './types.ts';

// Telegram Bot API, sendMessage only: https://core.telegram.org/bots/api#sendmessage

export const telegramConfigured = () => Boolean(telegramToken() && telegramChatId());

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A link, only for http(s) URLs; anything else is shown as plain text */
function link(url: string, label: string): string {
  try {
    const { protocol } = new URL(url);
    if (protocol === 'http:' || protocol === 'https:') return `<a href="${esc(url)}">${label}</a>`;
  } catch {
    // not a URL
  }
  return `${label}: ${esc(url)}`;
}

interface BotReply<T> {
  ok: boolean;
  result?: T;
  description?: string;
  error_code?: number;
  parameters?: { retry_after?: number };
}

async function botCall<T>(method: string, params: Record<string, unknown>): Promise<BotReply<T>> {
  if (!telegramConfigured()) throw new Error('Telegram non configurato (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID nel .env)');
  const res = await fetch(`https://api.telegram.org/bot${telegramToken()}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({ chat_id: telegramChatId(), ...params }),
  });
  return (await res.json().catch(() => ({ ok: false, description: `HTTP ${res.status}`, error_code: res.status }))) as BotReply<T>;
}

// Every message (alerts, resends, tests) goes through one queue: at least RESEND_SPACING_S
// seconds apart, so the channel stays well under Telegram's ~20 messages per minute.
let queue: Promise<unknown> = Promise.resolve();
let lastSentAt = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Send an HTML message to the channel; returns its message id */
export function sendTelegram(html: string): Promise<number> {
  const send = async (): Promise<number> => {
    await sleep(lastSentAt + RESEND_SPACING_S * 1000 - Date.now());
    try {
      const params = { text: html, parse_mode: 'HTML', link_preview_options: { is_disabled: true } };
      let r = await botCall<{ message_id: number }>('sendMessage', params);
      // Too many requests: Telegram says how long to wait; wait (up to a minute) and retry once
      const retryAfter = r.parameters?.retry_after;
      if (!r.ok && r.error_code === 429 && retryAfter !== undefined && retryAfter <= 60) {
        await sleep(retryAfter * 1000 + 500);
        r = await botCall<{ message_id: number }>('sendMessage', params);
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
 * ask Telegram to set the (empty) keyboard the message already has: nothing changes, and
 * the error says whether the message exists ("not modified") or was deleted ("not found").
 * Returns undefined when the answer is unclear.
 */
export async function messageExists(messageId: number): Promise<boolean | undefined> {
  const r = await botCall('editMessageReplyMarkup', { message_id: messageId, reply_markup: { inline_keyboard: [] } });
  const d = r.description ?? '';
  if (/not modified/i.test(d) || r.ok) return true;
  if (/not found/i.test(d)) return false;
  return undefined;
}

function mapsLink(match: MatchView): string {
  const url = jobMapsUrl(match);
  return url ? link(url, '🗺️ Mappa') : '';
}

/** Score in words and number: "Molto adatto (82/100)" */
const scoreText = (score: number | null) => `${SCORE_LABEL[scoreLevel(score ?? 0)]} (${score ?? '–'}/100)`;

/**
 * A job on the channel. The brief version (profile.notify.brief) leaves out what comes from the
 * CV and the preferences (the AI's reasons, the track): only the posting and the score.
 */
export function jobMessage(match: MatchView, profile: Profile): string {
  if (profile.notify.brief) {
    return [
      `🆕 <b>${esc(match.title)}</b>`,
      [match.company && `🏢 ${esc(match.company)}`, match.location && `📍 ${esc(match.location)}`].filter(Boolean).join('  '),
      `⭐ ${scoreText(match.score)}`,
      link(match.url, "📄 Apri l'annuncio"),
    ].filter(Boolean).join('\n');
  }
  const track = profile.tracks.find((t) => t.id === match.track)?.label;
  const lines = [
    `🆕 <b>${esc(match.title)}</b>`,
    match.roles.length ? `👔 ${esc(match.roles.join(' · '))}` : '',
    match.company ? `🏢 ${esc(match.company)}` : '',
    match.location ? `📍 ${esc(match.location)}` : '',
    `⭐ <b>${scoreText(match.score)}</b>${track ? ` · ${esc(track)}` : ''}`,
    match.pay ? `💶 ${esc(match.pay.label)}${match.pay.estimated ? ' (stima dal CCNL)' : ''}`
      + `${match.pay.netMonthly ? ` · netto circa ${match.pay.netMonthly[0].toLocaleString('it-IT', { useGrouping: 'always' })} €/mese` : ''}` : '',
    '',
    ...match.reasons.map((r) => `✅ ${esc(personalize(r, profile.name))}`),
    ...match.redFlags.map((r) => `⚠️ ${esc(personalize(r, profile.name))}`),
    match.trust !== null ? `🛡️ Affidabilità annuncio: ${TRUST_ADJECTIVE[trustLevel(match.trust)]} (${match.trust}/100)` : '',
    '',
    [link(match.url, "📄 Apri l'annuncio"), mapsLink(match)].filter(Boolean).join('  ·  '),
  ];
  return lines.filter((l, i, all) => l !== '' || (i > 0 && all[i - 1] !== '')).join('\n');
}
