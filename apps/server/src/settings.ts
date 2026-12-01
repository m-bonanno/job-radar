import type { AppSettings, SettingsUpdate } from '../../../shared/types.ts';
import { config } from './config.ts';
import { getSetting, setSetting } from './db.ts';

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
  linkedinEnabled: 'option:linkedin.enabled',
  freehireEnabled: 'option:freehire.enabled',
} as const;

const fromApp = (key: string) => getSetting(key)?.trim() || undefined;

export const joobleKey = () => fromApp(KEY.joobleKey) ?? config.jooble.apiKey;
export const braveKey = () => fromApp(KEY.braveKey) ?? config.brave.apiKey;
export const adzunaKeys = () => ({
  appId: fromApp(KEY.adzunaAppId) ?? config.adzuna.appId,
  appKey: fromApp(KEY.adzunaAppKey) ?? config.adzuna.appKey,
});
export const telegramToken = () => fromApp(KEY.telegramToken) ?? config.telegram.token;
export const telegramChatId = () => fromApp(KEY.telegramChatId) ?? config.telegram.chatId;
export function linkedinEnabled(): boolean {
  const app = fromApp(KEY.linkedinEnabled);
  return app !== undefined ? app === 'true' : config.linkedin.enabled;
}

/** freehire needs no key: on unless switched off in the app or with FREEHIRE_ENABLED=false */
export function freehireEnabled(): boolean {
  const app = fromApp(KEY.freehireEnabled);
  return app !== undefined ? app === 'true' : config.freehire.enabled;
}

const source = (key: string, env: unknown) => (fromApp(key) ? 'app' : env ? 'env' : null);

export function appSettings(): AppSettings {
  return {
    jooble: { source: source(KEY.joobleKey, config.jooble.apiKey) },
    brave: { source: source(KEY.braveKey, config.brave.apiKey) },
    adzuna: {
      appId: source(KEY.adzunaAppId, config.adzuna.appId),
      appKey: source(KEY.adzunaAppKey, config.adzuna.appKey),
    },
    telegram: {
      token: source(KEY.telegramToken, config.telegram.token),
      chatId: source(KEY.telegramChatId, config.telegram.chatId),
    },
    linkedin: { enabled: linkedinEnabled(), source: fromApp(KEY.linkedinEnabled) !== undefined ? 'app' : 'env' },
    freehire: { enabled: freehireEnabled() },
  };
}

/** Telegram tokens look like "123456789:AA…" */
const TOKEN = /^\d{5,12}:[A-Za-z0-9_-]{30,}$/;
/** A channel or group id ("-100…"), a user id, or a public @channel name */
const CHAT = /^(-?\d{5,20}|@[A-Za-z0-9_]{5,32})$/;
const JOOBLE = /^[A-Za-z0-9-]{20,64}$/;
const BRAVE = /^[A-Za-z0-9_-]{20,64}$/;
const ADZUNA = /^[A-Za-z0-9]{6,64}$/;

/** Apply what the UI sent ('' clears the app value); returns an Italian error message, or undefined */
export function updateSettings(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null) return 'Dati non validi';
  const b = body as SettingsUpdate;
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : undefined);
  const jooble = text(b.joobleKey);
  const brave = text(b.braveKey);
  const token = text(b.telegramToken);
  const chat = text(b.telegramChatId);
  const adzunaId = text(b.adzunaAppId);
  const adzunaKey = text(b.adzunaAppKey);
  if ((adzunaId && !ADZUNA.test(adzunaId)) || (adzunaKey && !ADZUNA.test(adzunaKey))) {
    return 'Le chiavi Adzuna non sembrano valide (solo lettere e numeri): le trovi su developer.adzuna.com';
  }
  if (jooble && !JOOBLE.test(jooble)) return 'La chiave Jooble non sembra valida (lettere, numeri e trattini)';
  if (brave && !BRAVE.test(brave)) return 'La chiave Brave Search non sembra valida (lettere, numeri e trattini)';
  if (token && !TOKEN.test(token)) return 'Il token Telegram non sembra valido: è come 123456789:AAE… (lo dà @BotFather)';
  if (chat && !CHAT.test(chat)) return "L'ID della chat Telegram non sembra valido: è come -1001234567890 oppure @nomecanale";
  if (jooble !== undefined) setSetting(KEY.joobleKey, jooble);
  if (brave !== undefined) setSetting(KEY.braveKey, brave);
  if (adzunaId !== undefined) setSetting(KEY.adzunaAppId, adzunaId);
  if (adzunaKey !== undefined) setSetting(KEY.adzunaAppKey, adzunaKey);
  if (token !== undefined) setSetting(KEY.telegramToken, token);
  if (chat !== undefined) setSetting(KEY.telegramChatId, chat);
  if (typeof b.linkedinEnabled === 'boolean') setSetting(KEY.linkedinEnabled, String(b.linkedinEnabled));
  if (typeof b.freehireEnabled === 'boolean') setSetting(KEY.freehireEnabled, String(b.freehireEnabled));
  return undefined;
}
