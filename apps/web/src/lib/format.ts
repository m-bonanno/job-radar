import type { PayView } from '../api.ts';

/** "ora", "12 min fa", "3 h fa", "ieri", "5 giorni fa" */
export function timeAgo(iso: string | null, now = Date.now()): string {
  if (!iso) return '';
  const min = Math.round((now - Date.parse(iso)) / 60_000);
  if (min < 1) return 'ora';
  if (min < 60) return `${min} min fa`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h fa`;
  const d = Math.round(h / 24);
  return d === 1 ? 'ieri' : `${d} giorni fa`;
}

/** How long until a moment, in words: "3 giorni e 9 ore", "7 ore e 20 minuti", "20 minuti", "meno di un minuto" */
export function timeUntil(iso: string, now = Date.now()): string {
  const min = Math.max(0, Math.floor((Date.parse(iso) - now) / 60_000));
  if (min < 1) return 'meno di un minuto';
  const days = Math.floor(min / 1440);
  const hours = Math.floor((min % 1440) / 60);
  const minutes = min % 60;
  const words = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);
  if (days > 0) return hours > 0 ? `${words(days, 'giorno', 'giorni')} e ${words(hours, 'ora', 'ore')}` : words(days, 'giorno', 'giorni');
  if (hours > 0) return minutes > 0 ? `${words(hours, 'ora', 'ore')} e ${words(minutes, 'minuto', 'minuti')}` : words(hours, 'ora', 'ore');
  return words(minutes, 'minuto', 'minuti');
}

/** The day a counter restarts at midnight: "lunedì 7" (local time of the browser) */
export const restartDay = (iso: string): string =>
  new Date(iso).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric' });

/** "15:40" (local time) */
export const clock = (iso: string) => new Date(iso).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });

/** "1 annuncio" / "3 annunci" */
export const capitalize = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The text up to about `max` characters, cut at a word and ended with "…" when longer */
export function clipWords(text: string, max: number): string {
  const t = text.trim();
  if (t.length <= max) return t;
  // One character more: a space right after the limit means the last word is whole
  const head = t.slice(0, max + 1);
  const cut = /\s/.test(head) ? head.replace(/\s+\S*$/, '') : head.slice(0, max);
  return `${cut.replace(/[\s,;:.]+$/, '')}…`;
}

/**
 * The pay explanation written under the facts in the details, only when it says more than the figure:
 * the monthly payments (13 or 14) or the yearly conversion. "Indicata nell'annuncio: 26.000 € l'anno"
 * would only repeat it.
 */
export function payNote(pay: PayView | null): string | null {
  return pay && /mensilità|su un anno/i.test(pay.detail) ? pay.detail : null;
}

export { displayTitle } from '../../../../shared/rules.ts';
