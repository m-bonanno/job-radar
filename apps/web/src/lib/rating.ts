import { RATING_REASONS, reasonsFor, STAR_LABEL, STARS } from '../../../../shared/rules.ts';
import type { Rating, RatingReason, Taste, TasteSummary } from '../api.ts';
import { plural } from './format.ts';

// «Ti piace?» on the cards and «Cosa ho imparato dai tuoi voti» in Profilo: what is sent and what is shown, out of
// the components so it can be tested

/** What a rating sends: stars (null only for a hidden posting), the chips of «Perché?», a note */
export interface RatingDraft {
  stars: number | null;
  reasons: RatingReason[];
  note: string;
}

export const draftOf = (r: Rating | null): RatingDraft => ({ stars: r?.stars ?? null, reasons: r?.reasons ?? [], note: r?.note ?? '' });

/** A chip on or off; the chips stay in their usual order */
export function toggleReason(list: readonly RatingReason[], r: RatingReason): RatingReason[] {
  const on = list.includes(r) ? list.filter((x) => x !== r) : [...list, r];
  return RATING_REASONS.filter((x) => on.includes(x));
}

/** New stars: the chips that no longer fit them go («Troppo lontano» on a 5) */
export function withStars(d: RatingDraft, stars: number): RatingDraft {
  const fit = reasonsFor(stars);
  return { ...d, stars, reasons: d.reasons.filter((r) => fit.includes(r)) };
}

/** The chips to show: the ones that fit the stars, and any picked that doesn't (so it can be taken off) */
export function chipsFor(stars: number | null, picked: readonly RatingReason[]): RatingReason[] {
  const fit = reasonsFor(stars);
  return RATING_REASONS.filter((r) => fit.includes(r) || picked.includes(r));
}

/** "3 stelle su 5: Così così", for screen readers and the tooltip of each star */
export const starsText = (n: (typeof STARS)[number]) => `${plural(n, 'stella', 'stelle')} su 5: ${STAR_LABEL[n]}`;

/** The same rating (nothing to send) */
export const sameDraft = (a: RatingDraft, b: RatingDraft) =>
  a.stars === b.stars && a.note.trim() === b.note.trim() && a.reasons.join() === b.reasons.join();

// ---- «Cosa ho imparato dai tuoi voti» -------------------------------------------------------------------

export const NO_TASTE: TasteSummary = { likes: [], dislikes: [], dealBreakers: [] };

/** A list of the summary as text to correct, one item a line, and back */
export const toLines = (list: readonly string[]) => list.join('\n');
export const fromLines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);

/** Nothing in any list */
export const isEmptyTaste = (s: TasteSummary | null) => !s || (!s.likes.length && !s.dislikes.length && !s.dealBreakers.length);

/** Under the summary: what it was learned from, and when it changes next (`every`: «Riadatta i punteggi ogni N voti») */
export function tasteStatus(t: Taste, every: number): string {
  if (t.learning) return "L'AI sta aggiornando il riassunto dai tuoi voti…";
  if (t.ratings === 0 && isEmptyTaste(t.summary)) {
    return 'Ancora nessun voto: dai le stelline agli annunci (in Annunci, «Ti piace?») o premi «Non mi interessa».';
  }
  const from = isEmptyTaste(t.summary) ? `${plural(t.ratings, 'voto', 'voti')} finora`
    : t.builtFrom === 0 ? 'Scritto da te'
    : `Imparato da ${plural(t.builtFrom, 'voto', 'voti')}${t.edited ? ', con le tue correzioni' : ''}`;
  if (every === 0) return `${from} · aggiornamento automatico spento.`;
  const left = every - t.newSince;
  return `${from} · ${left > 0 ? `si aggiorna tra ${plural(left, 'voto', 'voti')}` : 'si aggiorna a breve'}.`;
}
