import { createContext } from 'react';

/** What this install can send on Telegram (Stato's `telegram`): a bot, and the channel set in Impostazioni */
export interface TelegramReach {
  token: boolean;
  configured: boolean;
}

export const TelegramContext = createContext<TelegramReach>({ token: false, configured: false });

/**
 * Can a profile get a message now: a bot, and its own chat or the channel in Impostazioni (telegramReady on the
 * server). «Manda su Telegram» shows only then (#162): without it the button could only answer with an error.
 */
export const canSendTo = (reach: TelegramReach, notify: { chatId?: string }) =>
  reach.token && (Boolean(notify.chatId) || reach.configured);
