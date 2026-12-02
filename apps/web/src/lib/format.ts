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

/** "15:40" (local time) */
export const clock = (iso: string) => new Date(iso).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });

/** "1 annuncio" / "3 annunci" */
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
