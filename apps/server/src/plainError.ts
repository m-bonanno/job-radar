import type { ApiError } from '../../../shared/api.ts';

// Errors told in plain words (#160): the people using Job Radar are often not technical, so a failed action says
// what happened and what to do, and the error as it came (Telegram's answer, the AI's) goes behind «Dettagli
// tecnici» in the page.

/** An error already written for the person, in Italian: passed on as it is */
export class PlainError extends Error {}

/** The text of whatever was thrown */
export const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** A failure of the network rather than an answer: no connection, a name not found, a timeout */
const NETWORK = /timeout|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNRE|fetch failed|aborted|socket hang up/i;

/** What Telegram answered, in plain words, with what to do */
export function telegramPlain(raw: string): string {
  if (NETWORK.test(raw)) return 'Telegram non risponde: controlla la connessione a internet e riprova.';
  if (/unauthorized|\b401\b|invalid token/i.test(raw)) return 'Telegram non riconosce il bot: controlla il token in Impostazioni → Telegram.';
  if (/chat not found/i.test(raw)) return 'Telegram non trova la chat o il canale: controlla l\'ID e che il bot ne sia amministratore.';
  if (/forbidden|\b403\b|blocked|kicked|not a member|not enough rights/i.test(raw)) {
    return 'Il bot non può scrivere lì: è stato bloccato, tolto dal canale o non ne è amministratore.';
  }
  if (/too many requests|\b429\b/i.test(raw)) return 'Telegram chiede di rallentare: riprova tra qualche minuto.';
  if (/disk is full/i.test(raw)) return 'Il messaggio non è partito: il disco è pieno. Libera spazio e riprova.';
  return 'Telegram non ha accettato il messaggio.';
}

/**
 * The reply of a failed action: the plain sentence (or the error itself, when it was written for the person), and
 * the error as it came when it says more
 */
export function failure(plain: string, err: unknown): ApiError {
  if (err instanceof PlainError) return { error: err.message };
  const raw = errorText(err).slice(0, 500);
  return raw && raw !== plain ? { error: plain, detail: raw } : { error: plain };
}
