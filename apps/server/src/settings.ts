import type { AppSettings, KeySearch, SettingSource, SettingsUpdate, SourceId } from '../../../shared/types.ts';
import { config } from './config.ts';
import { getSetting, setSetting, sourceStatuses } from './db.ts';

// Keys and switches set from the UI (Impostazioni), stored in the local database (data/). A value
// set in the app wins over the one in .env; clearing it in the app falls back to .env again.
// Secret values never go back to the browser: only whether they are set and where from.

const KEY = {
  joobleKey: 'secret:jooble.apiKey',
  braveKey: 'secret:brave.apiKey',
  adzunaAppId: 'secret:adzuna.appId',
  adzunaAppKey: 'secret:adzuna.appKey',
  telegramToken: 'secret:telegram.token',
  telegramChatId: 'secret:telegram.chatId',
  telegramWarnChatId: 'secret:telegram.warnChatId',
  linkedinEnabled: 'option:linkedin.enabled',
  freehireEnabled: 'option:freehire.enabled',
  freehireCompanyPagesOnly: 'option:freehire.companyPagesOnly',
  cliclavoroEnabled: 'option:cliclavoro.enabled',
  joobleEnabled: 'option:jooble.enabled',
  adzunaEnabled: 'option:adzuna.enabled',
  joobleKeyAt: 'option:jooble.keyAt',
  adzunaKeyAt: 'option:adzuna.keyAt',
  adzunaEveryHours: 'option:adzuna.everyHours',
  braveRefreshMonths: 'option:brave.refreshMonths',
} as const;

const fromApp = (key: string) => getSetting(key)?.trim() || undefined;

export const joobleKey = () => fromApp(KEY.joobleKey) ?? config.jooble.apiKey;
export const braveKey = () => fromApp(KEY.braveKey) ?? config.brave.apiKey;
export const adzunaKeys = () => ({
  appId: fromApp(KEY.adzunaAppId) ?? config.adzuna.appId,
  appKey: fromApp(KEY.adzunaAppKey) ?? config.adzuna.appKey,
});
const adzunaKeySet = () => Boolean(adzunaKeys().appId && adzunaKeys().appKey);

/**
 * Jooble and Adzuna search when they have a key and aren't switched off in Impostazioni: on unless switched off, so a
 * key in .env still works by itself, and switching off keeps the key (#248)
 */
export const joobleEnabled = () => fromApp(KEY.joobleEnabled) !== 'false';
export const adzunaEnabled = () => fromApp(KEY.adzunaEnabled) !== 'false';

/** A site's error that says the key was turned down: Stato and the key's line in Impostazioni say so */
export const keyRefused = (error: string | null | undefined) => /\b(401|403)\b/.test(error ?? '');

/** How the source's last search went, if it came after its key was last changed in the app */
function lastSearch(id: SourceId, keyAt: string): KeySearch | null {
  const row = sourceStatuses().find((r) => r.source === id);
  if (!row?.last_run_at) return null;
  const changed = fromApp(keyAt);
  if (changed && Date.parse(row.last_run_at) < Date.parse(changed)) return null;
  const ok = row.last_ok_at === row.last_run_at;
  return { at: row.last_run_at, ok, keyRefused: !ok && keyRefused(row.last_error) };
}

// The bot's @username as Telegram last told it, for the token it was asked with (telegram.ts askBot fills it in): the
// line «Collegato al bot @nome» in Impostazioni. null: Telegram turned that token down
let bot: { token: string; name: string | null } | undefined;
export function noteBot(token: string, name: string | null): void {
  bot = { token, name };
}
/** The bot's @username for the token in use (undefined: not known), or null when Telegram turned it down */
export function knownBot(): string | null | undefined {
  const token = telegramToken();
  return token && bot?.token === token ? bot.name : undefined;
}
/** Hours between Adzuna searches chosen in the app (null: as often as its free limit allows) */
export function adzunaEveryHours(): number | null {
  const h = Number(fromApp(KEY.adzunaEveryHours));
  return Number.isInteger(h) && h >= 1 && h <= 24 ? h : null;
}
/** After how many months a company is searched on Brave again (0: never); 3 unless chosen */
export const BRAVE_REFRESH_CHOICES = [1, 3, 6, 12, 0];
export function braveRefreshMonths(): number {
  const v = fromApp(KEY.braveRefreshMonths);
  const m = Number(v);
  return v !== undefined && BRAVE_REFRESH_CHOICES.includes(m) ? m : 3;
}

/** Whether a company last searched on Brave at `braveAt` is due for another search */
export function braveDue(braveAt: string | undefined, now = Date.now()): boolean {
  if (!braveAt) return true;
  const months = braveRefreshMonths();
  return months > 0 && now - Date.parse(braveAt) > months * 30 * 86_400_000;
}

export const telegramToken = () => fromApp(KEY.telegramToken) ?? config.telegram.token;
export const telegramChatId = () => fromApp(KEY.telegramChatId) ?? config.telegram.chatId;
/**
 * Where technical warnings go («Avvisi tecnici»): usually the installer's private chat with the bot. Only
 * set in the app; none by default, and then problems show only on the Stato page.
 */
export const telegramWarnChatId = () => fromApp(KEY.telegramWarnChatId);
export function linkedinEnabled(): boolean {
  const app = fromApp(KEY.linkedinEnabled);
  return app !== undefined ? app === 'true' : config.linkedin.enabled;
}

/** freehire needs no key: on unless switched off in the app or with FREEHIRE_ENABLED=false */
export function freehireEnabled(): boolean {
  const app = fromApp(KEY.freehireEnabled);
  return app !== undefined ? app === 'true' : config.freehire.enabled;
}

/** freehire without the postings it takes from other job sites (#255): off unless switched on in the app */
export const freehireCompanyPagesOnly = () => fromApp(KEY.freehireCompanyPagesOnly) === 'true';

/** ClicLavoro Veneto: off unless switched on in the app or with CLICLAVORO_ENABLED=true */
export function cliclavoroEnabled(): boolean {
  const app = fromApp(KEY.cliclavoroEnabled);
  return app !== undefined ? app === 'true' : config.cliclavoro.enabled;
}

/** Where a key is set: 'both' when the app's is in use and the .env file has one too, which comes back once it goes */
const source = (key: string, env: unknown): SettingSource => (fromApp(key) ? (env ? 'both' : 'app') : env ? 'env' : null);

/**
 * `adzunaMinHours`: the shortest interval Adzuna's free limit allows (computed by the source); `brave`: the
 * searches made this month and the monthly cap (counted by about.ts); `toLink`: a profile the person sees has nowhere
 * for its alerts (routes/settings.ts works it out for whoever asks)
 */
export function appSettings(
  adzunaMinHours: number, brave: { used: number; monthly: number; week: number; weekly: number }, toLink = false,
): AppSettings {
  const known = knownBot();
  return {
    jooble: {
      source: source(KEY.joobleKey, config.jooble.apiKey), enabled: joobleEnabled(),
      lastSearch: joobleKey() ? lastSearch('jooble', KEY.joobleKeyAt) : null,
    },
    brave: { source: source(KEY.braveKey, config.brave.apiKey), ...brave, refreshMonths: braveRefreshMonths() },
    adzuna: {
      appId: source(KEY.adzunaAppId, config.adzuna.appId),
      appKey: source(KEY.adzunaAppKey, config.adzuna.appKey),
      enabled: adzunaEnabled(),
      lastSearch: adzunaKeySet() ? lastSearch('adzuna', KEY.adzunaKeyAt) : null,
      everyHours: adzunaEveryHours(),
      minHours: adzunaMinHours,
    },
    telegram: {
      token: source(KEY.telegramToken, config.telegram.token),
      chatId: source(KEY.telegramChatId, config.telegram.chatId),
      warnChatId: source(KEY.telegramWarnChatId, undefined),
      bot: known ?? null,
      botRefused: known === null,
      toLink,
    },
    linkedin: { enabled: linkedinEnabled(), source: fromApp(KEY.linkedinEnabled) !== undefined ? 'app' : 'env' },
    freehire: { enabled: freehireEnabled(), companyPagesOnly: freehireCompanyPagesOnly() },
    cliclavoro: { enabled: cliclavoroEnabled() },
  };
}

/** Telegram tokens look like "123456789:AA…" */
const TOKEN = /^\d{5,12}:[A-Za-z0-9_-]{30,}$/;
/** A channel or group id ("-100…"), a user id, or a public @channel name */
const CHAT = /^(-?\d{5,20}|@[A-Za-z0-9_]{5,32})$/;
const JOOBLE = /^[A-Za-z0-9-]{20,64}$/;
const BRAVE = /^[A-Za-z0-9_-]{20,64}$/;
const ADZUNA = /^[A-Za-z0-9]{6,64}$/;

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : undefined);

/** The bot token in what the UI sent, when it sets one (not when it clears it): asked of Telegram before saving */
export const tokenToCheck = (body: unknown): string | undefined =>
  (typeof body === 'object' && body !== null ? text((body as SettingsUpdate).telegramToken) || undefined : undefined);

/** Whether what the UI sent can be saved: an Italian error message, or undefined. Nothing is written */
export function settingsError(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null) return 'Dati non validi';
  const b = body as SettingsUpdate;
  const adzunaId = text(b.adzunaAppId);
  const adzunaKey = text(b.adzunaAppKey);
  const jooble = text(b.joobleKey);
  const brave = text(b.braveKey);
  const token = text(b.telegramToken);
  const chat = text(b.telegramChatId);
  const warnChat = text(b.telegramWarnChatId);
  if ((adzunaId && !ADZUNA.test(adzunaId)) || (adzunaKey && !ADZUNA.test(adzunaKey))) {
    return 'Le chiavi Adzuna non sembrano valide (solo lettere e numeri): le trovi su developer.adzuna.com';
  }
  if (jooble && !JOOBLE.test(jooble)) return 'La chiave Jooble non sembra valida (lettere, numeri e trattini)';
  if (brave && !BRAVE.test(brave)) return 'La chiave Brave Search non sembra valida (lettere, numeri e trattini)';
  if (token && !TOKEN.test(token)) return 'Il token Telegram non sembra valido: è come 123456789:AAE… (lo dà @BotFather)';
  if ((chat && !CHAT.test(chat)) || (warnChat && !CHAT.test(warnChat))) {
    return "L'ID della chat Telegram non sembra valido: è come -1001234567890, 123456789 oppure @nomecanale";
  }
  if (b.braveRefreshMonths !== undefined && !BRAVE_REFRESH_CHOICES.includes(b.braveRefreshMonths)) {
    return 'Dopo quanto ricercare su Brave: 1, 3, 6 o 12 mesi, oppure mai';
  }
  const h = b.adzunaEveryHours;
  if (h !== undefined && h !== null && (!Number.isInteger(h) || h < 1 || h > 24)) return 'Ogni quante ore cercare su Adzuna: da 1 a 24';
  return undefined;
}

/** Apply what the UI sent ('' clears the app value); returns an Italian error message, or undefined */
export function updateSettings(body: unknown): string | undefined {
  const error = settingsError(body);
  if (error) return error;
  const b = body as SettingsUpdate;
  const jooble = text(b.joobleKey);
  const brave = text(b.braveKey);
  const token = text(b.telegramToken);
  const chat = text(b.telegramChatId);
  const warnChat = text(b.telegramWarnChatId);
  const adzunaId = text(b.adzunaAppId);
  const adzunaKey = text(b.adzunaAppKey);
  // A first key turns its source on (saving one means using it); a changed key's line in Impostazioni waits for the
  // next search, not the one before
  const hadJooble = Boolean(joobleKey());
  const hadAdzuna = adzunaKeySet();
  const at = new Date().toISOString();
  if (jooble !== undefined) {
    setSetting(KEY.joobleKey, jooble);
    setSetting(KEY.joobleKeyAt, at);
    if (jooble && !hadJooble) setSetting(KEY.joobleEnabled, 'true');
  }
  if (brave !== undefined) setSetting(KEY.braveKey, brave);
  if (adzunaId !== undefined) setSetting(KEY.adzunaAppId, adzunaId);
  if (adzunaKey !== undefined) setSetting(KEY.adzunaAppKey, adzunaKey);
  if (adzunaId !== undefined || adzunaKey !== undefined) {
    setSetting(KEY.adzunaKeyAt, at);
    if (adzunaKeySet() && !hadAdzuna) setSetting(KEY.adzunaEnabled, 'true');
  }
  if (token !== undefined) setSetting(KEY.telegramToken, token);
  if (chat !== undefined) setSetting(KEY.telegramChatId, chat);
  if (warnChat !== undefined) setSetting(KEY.telegramWarnChatId, warnChat);
  if (typeof b.joobleEnabled === 'boolean') setSetting(KEY.joobleEnabled, String(b.joobleEnabled));
  if (typeof b.adzunaEnabled === 'boolean') setSetting(KEY.adzunaEnabled, String(b.adzunaEnabled));
  if (typeof b.linkedinEnabled === 'boolean') setSetting(KEY.linkedinEnabled, String(b.linkedinEnabled));
  if (typeof b.freehireEnabled === 'boolean') setSetting(KEY.freehireEnabled, String(b.freehireEnabled));
  if (typeof b.freehireCompanyPagesOnly === 'boolean') {
    setSetting(KEY.freehireCompanyPagesOnly, String(b.freehireCompanyPagesOnly));
  }
  if (typeof b.cliclavoroEnabled === 'boolean') setSetting(KEY.cliclavoroEnabled, String(b.cliclavoroEnabled));
  if (b.braveRefreshMonths !== undefined) setSetting(KEY.braveRefreshMonths, String(b.braveRefreshMonths));
  if (b.adzunaEveryHours === null) setSetting(KEY.adzunaEveryHours, '');
  else if (b.adzunaEveryHours !== undefined) setSetting(KEY.adzunaEveryHours, String(b.adzunaEveryHours));
  return undefined;
}
