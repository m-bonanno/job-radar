import { config } from './config.ts';
import type { MatchView } from './db.ts';
import type { Profile } from './types.ts';

// Telegram Bot API, sendMessage only: https://core.telegram.org/bots/api#sendmessage

export const telegramConfigured = () => Boolean(config.telegram.token && config.telegram.chatId);

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export async function sendTelegram(html: string): Promise<void> {
  if (!telegramConfigured()) throw new Error('Telegram non configurato (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID nel .env)');
  const res = await fetch(`https://api.telegram.org/bot${config.telegram.token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({
      chat_id: config.telegram.chatId,
      text: html,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
    }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { description?: string };
    throw new Error(`Telegram: ${body.description ?? `HTTP ${res.status}`}`);
  }
}

/** Google Maps search for the company in the job's location (no API key needed) */
export function mapsUrl(company: string | null, location: string | null): string | undefined {
  const query = [company, location].filter(Boolean).join(', ');
  return query ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}` : undefined;
}

function mapsLink(match: MatchView): string {
  const url = mapsUrl(match.company, match.location);
  return url ? `<a href="${esc(url)}">🗺️ Mappa</a>` : '';
}

export function jobMessage(match: MatchView, profile: Profile): string {
  const track = profile.tracks.find((t) => t.id === match.track)?.label;
  const lines = [
    `🆕 <b>${esc(match.title)}</b>`,
    match.company ? `🏢 ${esc(match.company)}` : '',
    match.location ? `📍 ${esc(match.location)}` : '',
    `⭐ <b>${match.score}/100</b>${track ? ` · ${esc(track)}` : ''}`,
    match.salary ? `💶 ${esc(match.salary)}` : '',
    '',
    ...match.reasons.map((r) => `✅ ${esc(r)}`),
    ...match.redFlags.map((r) => `⚠️ ${esc(r)}`),
    '',
    [`<a href="${esc(match.url)}">📄 Apri l'annuncio</a>`, mapsLink(match)].filter(Boolean).join('  ·  '),
  ];
  return lines.filter((l, i, all) => l !== '' || (i > 0 && all[i - 1] !== '')).join('\n');
}
