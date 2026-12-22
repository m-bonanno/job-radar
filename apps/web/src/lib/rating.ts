import {
  AGREEMENT_MIN, personalize, RATING_REASON_LABEL, RATING_REASONS, reasonsFor, SCORE_LABEL, STAR_LABEL, STARS,
} from '../../../../shared/rules.ts';
import type { Agreement, Match, Rating, RatingReason, Taste, TasteSummary, UserState } from '../api.ts';
import { plural } from './format.ts';
import { bucket } from './matches.ts';

// «Ti piace?» on the cards and «Cosa l'AI ha imparato dai tuoi voti» in Profilo: what is sent and what is shown, out of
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

/**
 * Sends one wish at a time, the newest only: one made while another is on its way waits for it, and a third replaces
 * the second (arrow keys over the stars, quick taps on the chips, the stars taken back just after). `post` makes the
 * request; `idle` is called when nothing is left to send, with the error that stopped it if one did.
 */
export function latestOnly<T>(post: (wish: T) => Promise<void>, idle: (error?: unknown) => void): (wish: T) => void {
  let wanted: { wish: T } | null = null;
  let sending = false;
  return (wish) => {
    wanted = { wish };
    if (sending) return;
    sending = true;
    void (async () => {
      try {
        while (wanted) {
          const next: T = wanted.wish;
          wanted = null;
          await post(next);
        }
        idle();
      } catch (err) {
        wanted = null;
        idle(err);
      } finally {
        sending = false;
      }
    })();
  };
}

/** The toast with «Annulla»: the posting that left the list, and the state «Annulla» gives it back */
export interface Undo {
  m: Match;
  to: UserState;
}

/**
 * After a card's state changed from `before` (undefined: something else on the card changed, like its workplace):
 * the toast, since every change of state takes the posting out of the list it was in (saved, applied, hidden,
 * expired, put back), with «Annulla» to put it back where it was; null when the state stayed. An application put
 * back and then restored keeps its date and stage (the server keeps them).
 */
export function undoAfterChange(m: Match, before: UserState | undefined): Undo | null {
  if (before === undefined || before === m.userState) return null;
  return { m, to: before };
}

/** What the posting stopped being, once put back among the postings to look at */
const LEFT: Record<UserState, string> = {
  new: 'rimesso tra gli annunci', saved: 'tolto dai salvati', applied: 'tolto dalle candidature', hidden: 'non più nascosto',
  expired: 'non più tra gli scaduti',
};

/** The toast's sentence (and the screen readers'): what happened to the posting, and where it is now */
export function undoText(u: Undo, now = Date.now()): string {
  const title = `«${u.m.title.slice(0, 60)}»`;
  switch (u.m.userState) {
    case 'hidden': return `${title} nascosto: lo trovi nell'archivio.`;
    case 'expired': return `${title} scaduto: lo trovi nell'archivio.`;
    case 'saved': return `${title} salvato: lo trovi in «Salvati».`;
    case 'applied': return `${title} segnato tra le candidature: lo trovi in «Candidature».`;
    default:
      return `${title} ${LEFT[u.to]}: ${bucket(u.m, now) === 'inbox' ? 'è di nuovo in «Da vedere».' : "lo trovi nell'archivio."}`;
  }
}

/**
 * The toast after a rating was saved: it stays as it is (the rating doesn't hide anything), and shows the new
 * chips when it is about the same posting
 */
export const undoAfterRating = (undo: Undo | null, m: Match): Undo | null =>
  (undo && undo.m.jobId === m.jobId && undo.m.profileId === m.profileId ? { ...undo, m } : undo);

/** The note as «Motivo già dato» quotes it: one line */
const NOTE_SHOWN = 60;

/**
 * «Non mi interessa» on a posting that already has a reason (the chips of its rating, or its note): the toast says
 * that reason stands, with «Cambia», instead of asking «Perché?» again (#210). Null when there is none: it asks.
 */
export function reasonGiven(r: Rating | null): string | null {
  if (!r) return null;
  const why = r.reasons.map((x) => RATING_REASON_LABEL[x]).join(', ');
  if (why) return `Motivo già dato: ${why}.`;
  const note = r.note.trim();
  if (!note) return null;
  return `Motivo già dato: «${note.length > NOTE_SHOWN ? `${note.slice(0, NOTE_SHOWN - 1).trimEnd()}…` : note}».`;
}

/** The same rating (nothing to send) */
/** Stars that say «I like it»: on a posting not saved yet, the «Perché?» panel offers to save it (#162) */
export const OFFER_SAVE_FROM = 4;

/** Rating a posting doesn't save it: after OFFER_SAVE_FROM stars on one still in «Da vedere», the panel asks */
export const offersSave = (m: Pick<Match, 'userState'>, stars: number | null): boolean =>
  m.userState === 'new' && stars !== null && stars >= OFFER_SAVE_FROM;

let openPanel: { id: string; close: () => void } | null = null;

/**
 * One «Perché?» panel open at a time: opening one closes the one open on another card (#162). Returns what to
 * call when this one closes.
 */
export function panelOpened(id: string, close: () => void): () => void {
  if (openPanel && openPanel.id !== id) openPanel.close();
  openPanel = { id, close };
  return () => {
    if (openPanel?.id === id) openPanel = null;
  };
}

export const sameDraft = (a: RatingDraft, b: RatingDraft) =>
  a.stars === b.stars && a.note.trim() === b.note.trim() && a.reasons.join() === b.reasons.join();

/**
 * On a card: why the profile's ratings moved its score, «Dai tuoi voti: Simile agli studi medici che ti sono
 * piaciuti»; null when they moved nothing. The points are under the score (tasteShiftText, #236). Shown only in the
 * app, never sent to Telegram.
 */
export function tasteLine(m: Pick<Match, 'tasteShift' | 'tasteNote'>, profileName: string): string | null {
  const n = m.tasteShift;
  if (!n) return null;
  const why = m.tasteNote ? personalize(m.tasteNote, profileName).replace(/\.$/, '')
    : n > 0 ? 'simile ad annunci che ti sono piaciuti' : 'simile ad annunci che non ti sono piaciuti';
  return `Dai tuoi voti: ${why}`;
}

/**
 * The points the ratings added or took off, under the card's score (#236): the short «+6» / «−1» and the words
 * («6 punti in più dai tuoi voti»); null when they moved nothing
 */
export function tasteShiftText(n: number | null | undefined): { short: string; words: string } | null {
  if (!n) return null;
  return { short: `${n > 0 ? '+' : '−'}${Math.abs(n)}`, words: `${plural(Math.abs(n), 'punto', 'punti')} in ${n > 0 ? 'più' : 'meno'} dai tuoi voti` };
}

// ---- «Cosa l'AI ha imparato dai tuoi voti» -------------------------------------------------------------------

export const NO_TASTE: TasteSummary = { likes: [], dislikes: [], dealBreakers: [] };

/** A list of the summary as text to correct, one item a line, and back */
export const toLines = (list: readonly string[]) => list.join('\n');
export const fromLines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);

/** Nothing in any list */
export const isEmptyTaste = (s: TasteSummary | null) => !s || (!s.likes.length && !s.dislikes.length && !s.dealBreakers.length);

/** Under the summary: what it was learned from, and when it changes next (`every`: «Impara dai tuoi voti», every how many new ratings) */
export function tasteStatus(t: Taste, every: number): string {
  if (t.learning) return "L'AI sta aggiornando il riassunto dai tuoi voti…";
  if (t.ratings === 0 && isEmptyTaste(t.summary)) {
    return 'Ancora nessun voto: dai le stelline agli annunci («Ti piace?», in ogni annuncio, o sotto gli avvisi su Telegram) o premi «Non mi interessa».';
  }
  const from = isEmptyTaste(t.summary) ? `${plural(t.ratings, 'voto', 'voti')} finora`
    : t.builtFrom === 0 ? 'Scritto da te'
    : `Imparato da ${plural(t.builtFrom, 'voto', 'voti')}${t.edited ? ', con le tue correzioni' : ''}`;
  if (every === 0) return `${from} · spento: i voti non cambiano i punteggi.`;
  const left = every - t.newSince;
  return `${from} · ${left > 0 ? `si aggiorna tra ${plural(left, 'voto', 'voti')}` : 'si aggiorna a breve'}.`;
}

/** «Quanto l'AI ti capisce», in words: the share as «7 volte su 10» (null while too few), what it means, and before */
export interface AgreementView {
  share: string | null;
  text: string;
  before: string | null;
}

const tenths = (p: { rated: number; agree: number }) => Math.round((p.agree / p.rated) * 10);

/** How often the score a posting had agreed with the stars it got, for people who don't read percentages */
export function agreementView(a: Agreement): AgreementView {
  if (a.rated < AGREEMENT_MIN) {
    return {
      share: null,
      text: `Dopo ${AGREEMENT_MIN} voti con le stelle qui vedrai quante volte il punteggio dell'AI era d'accordo con te `
        + `(finora ${plural(a.rated, 'voto', 'voti')}).`,
      before: null,
    };
  }
  const text = `Negli ultimi ${plural(a.rated, 'voto', 'voti')} con le stelle il punteggio era quello giusto ${plural(a.agree, 'volta', 'volte')}: `
    + `«${SCORE_LABEL.high}» per 4–5 stelle, «${SCORE_LABEL.mid}» per 3, «${SCORE_LABEL.low}» per 1–2.`;
  let before: string | null = null;
  if (a.before) {
    const diff = a.agree / a.rated - a.before.agree / a.before.rated;
    const trend = diff > 0.05 ? 'ora va meglio' : diff < -0.05 ? 'ora va un po’ peggio' : 'più o meno come ora';
    before = `Nei ${plural(a.before.rated, 'voto', 'voti')} prima: ${tenths(a.before)} volte su 10 (${trend}).`;
  }
  return { share: `${tenths(a)} volte su 10`, text, before };
}

/**
 * How the AI's examples are picked, for Profilo: by what the rated postings say (the comparing model is installed), or
 * by title and role, with where the comparing model is
 */
export function examplesText(by: Taste['examplesBy']): string {
  return by === 'meaning'
    ? 'Per ogni nuovo annuncio l\'AI guarda gli annunci che hai votato più simili per contenuto, anche se scritti con '
      + 'altre parole.'
    : 'Per ogni nuovo annuncio l\'AI guarda gli annunci che hai votato con un titolo o un ruolo in comune. Con il '
      + 'modello «Confronto tra annunci» (Impostazioni → Modello AI) li sceglie per contenuto, anche se scritti con altre '
      + 'parole.';
}
