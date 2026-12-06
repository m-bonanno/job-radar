import { createHash, randomBytes } from 'node:crypto';
import type { AiSetup } from '../../../shared/types.ts';
import { arrivesText, esc } from './messages.ts';
import { getSetting, profileKey, setSetting } from './db.ts';
import { listProfiles, saveProfile } from './profiles.ts';
import { botCall } from './telegram.ts';
import { PlainError } from './plainError.ts';
import { withoutAi } from './scorer.ts';
import { telegramToken } from './settings.ts';
import type { Profile } from './types.ts';

// Alerts in a private chat with the install's bot, without a channel: Profilo makes a link
// (t.me/<bot>?start=<code>), the person taps it and presses «Avvia», and the bot's /start <code> makes that chat
// the profile's own (notify.chatId). The code is used once and lasts an hour; only its hash is kept. /stop in the
// chat, or «Scollega» in Profilo, stops it. A chat belongs to one profile at a time.

/** How long a link works */
export const LINK_MINUTES = 60;

interface Pending {
  hash: string;
  expiresAt: string;
}

const hashOf = (code: string) => createHash('sha256').update(code).digest('hex');
const linkKey = (profileId: string) => profileKey('telegramLink', profileId);

function pendingOf(profileId: string, now: number): Pending | undefined {
  try {
    const p = JSON.parse(getSetting(linkKey(profileId)) || 'null') as Pending | null;
    return p && Date.parse(p.expiresAt) > now ? p : undefined;
  } catch {
    return undefined;
  }
}

/** Is some profile's link waiting to be tapped? (the bot reads its messages meanwhile) */
export function linkPending(now = Date.now()): boolean {
  return listProfiles().some((p) => pendingOf(p.id, now) !== undefined);
}

// The bot's @username, for the link: asked once per token
let known: { token: string; username: string } | undefined;
export async function botUsername(): Promise<string> {
  const token = telegramToken();
  if (!token) throw new PlainError('Telegram non è collegato: imposta il bot in Impostazioni → Telegram.');
  if (known?.token === token) return known.username;
  const r = await botCall<{ username?: string }>('getMe', {}, { chat: false });
  if (!r.ok || !r.result?.username) throw new Error(`Telegram non risponde: ${r.description ?? 'riprova tra poco'}`);
  known = { token, username: r.result.username };
  return known.username;
}

/** A new link for the profile (the one made before stops working) */
export async function newLink(profile: Profile, now = Date.now()): Promise<{ url: string; expiresAt: string }> {
  const username = await botUsername();
  // 22 characters of [A-Za-z0-9_-]: what a start parameter may hold
  const code = randomBytes(16).toString('base64url');
  const expiresAt = new Date(now + LINK_MINUTES * 60_000).toISOString();
  setSetting(linkKey(profile.id), JSON.stringify({ hash: hashOf(code), expiresAt } satisfies Pending));
  return { url: `https://t.me/${username}?start=${code}`, expiresAt };
}

/** Stop alerts going to a profile's private chat (the channel is left as it is) */
function unlink(profile: Profile): Profile {
  const updated = { ...profile, notify: { ...profile.notify, telegram: false, chatId: undefined } };
  saveProfile(updated);
  return updated;
}

/**
 * /start <code> in a private chat: the chat becomes the profile's, alerts on. Profiles that had this chat lose it.
 * Undefined for a code that is wrong, used or expired.
 */
export function linkChat(code: string, chatId: string, now = Date.now()): { profile: Profile; moved: Profile[] } | undefined {
  const hash = hashOf(code);
  const owner = listProfiles().find((p) => pendingOf(p.id, now)?.hash === hash);
  if (!owner) return undefined;
  setSetting(linkKey(owner.id), '');
  const moved = listProfiles().filter((p) => p.id !== owner.id && p.notify.chatId === chatId).map(unlink);
  const profile = { ...owner, notify: { ...owner.notify, telegram: true, chatId } };
  saveProfile(profile);
  // As when alerts are switched on in Profilo: only postings found from now on are sent
  if (!owner.notify.telegram || !getSetting(profileKey('notifyEnabledAt', owner.id))) {
    setSetting(profileKey('notifyEnabledAt', owner.id), new Date(now).toISOString());
  }
  return { profile, moved };
}

/** /stop in a private chat: the profiles it served stop */
export function unlinkChat(chatId: string): Profile[] {
  return listProfiles().filter((p) => p.notify.chatId === chatId).map(unlink);
}

/**
 * What the bot answers to /start and /stop, in Italian; undefined for any other message (not answered, not kept).
 * `setup`: aiSetup()'s, so a profile with no AI at all is told it gets only the daily summary (#225)
 */
export function commandReply(
  text: string, chatId: string, now = Date.now(), setup: AiSetup | null = null,
): { html: string; changed: Profile[] } | undefined {
  const start = /^\/start(?:@\w+)?(?:\s+(\S+))?\s*$/.exec(text.trim());
  if (start) {
    const code = start[1];
    if (!code) {
      return { html: 'Per ricevere qui gli annunci, apri il link da Job Radar → Profilo → Avvisi → «Collega Telegram».', changed: [] };
    }
    const done = /^[A-Za-z0-9_-]{16,64}$/.test(code) ? linkChat(code, chatId, now) : undefined;
    if (!done) {
      return {
        html: "Questo link non vale più: dura un'ora e si usa una volta. Aprine uno nuovo da Job Radar → Profilo → Avvisi.",
        changed: [],
      };
    }
    const { profile, moved } = done;
    const before = moved.length ? `\nQuesta chat non riceve più gli annunci di ${moved.map((p) => `<b>${esc(p.name)}</b>`).join(', ')}.` : '';
    // Without any AI (#225, `setup`: still to install) only the daily summary carries postings
    const noAi = withoutAi([profile.id], setup).length > 0;
    return {
      html: `✅ Collegato a Job Radar: ${arrivesText(profile, `<b>${esc(profile.name)}</b>`, noAi)}${before}\n`
        // The stars come with one message per posting, not with the daily summary (nor without an AI: none comes)
        + (profile.notify.digestHour === undefined && !noAi ? 'Ti piace? Tocca le stelle sotto ogni annuncio: Job Radar impara dai tuoi voti.\n' : '')
        + 'Per smettere, scrivi /stop.',
      changed: [profile, ...moved],
    };
  }
  if (/^\/stop(?:@\w+)?\s*$/.test(text.trim())) {
    const stopped = unlinkChat(chatId);
    return {
      html: stopped.length
        ? `Avvisi fermati: questa chat non riceve più gli annunci di ${stopped.map((p) => `<b>${esc(p.name)}</b>`).join(', ')}. `
          + 'Per riattivarli, apri un nuovo link da Job Radar → Profilo → Avvisi.'
        : 'Questa chat non riceve avvisi di Job Radar.',
      changed: stopped,
    };
  }
  return undefined;
}
