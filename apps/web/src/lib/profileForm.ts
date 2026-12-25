// Profilo's form (#248): what the bar at the bottom says after a save and what it asks then, what keeps «Salva» from
// working, and the plain words for the choices the cards show (the hours for the bus, which postings go to Telegram,
// how often the AI learns from the ratings, an exclusion already covered). No DOM here: tested in Node (apps/web/test).

import { LANGUAGE_NAME } from '../../../../shared/pay.ts';
import {
  isPrivateChat, POSTING_LANGUAGES, RELEARN_EVERY, SCORE_GREAT, SCORE_LABEL, SCORE_OK, scoreLevel,
} from '../../../../shared/rules.ts';
import type { ExcludePreset } from '../../../../shared/suggestions.ts';
import type { Commute, PostingLanguage, Profile, Shift, Shifts, WeekdayPeriod } from '../../../../shared/types.ts';
import { readAmount } from './career.ts';

/** Said on a card whose changes are saved as they are made, not by «Salva» in the bar at the bottom */
export const SAVES_NOW = 'Si salva subito, senza «Salva».';

/**
 * The form when the saved profile changes under it (a save just over, another page, Telegram): what was edited here stays,
 * all the rest takes the new value, or «Salva» would put the old one back. A list (words, types of work) counts as one thing
 */
export function followSaved<T>(draft: T, before: T, now: T): T {
  if (JSON.stringify(draft) === JSON.stringify(before)) return now;
  if (![draft, before, now].every((v) => v instanceof Object && !Array.isArray(v))) return draft;
  const both = { ...now, ...draft };
  for (const key in both) both[key] = followSaved(draft[key], before[key], now[key]);
  return both;
}

/**
 * The whole number in what is typed («1.200», «1,200», «35,50»), brought inside its limits; undefined for an empty field or a 0
 * they leave out, null when it isn't a number («1200 euro»: the one read before stays)
 */
export function readNumber(text: string, { min, max }: { min: number; max: number }): number | null | undefined {
  if (!text.trim()) return undefined;
  const n = readAmount(text.replace(/,(\d{3})\s*$/, '$1'));
  if (n === null) return null;
  return n === 0 && min > 0 ? undefined : Math.min(max, Math.max(min, Math.round(n)));
}

/** What keeps «Salva» from working (the server would refuse the profile), said in the bar with the part to fix it in */
export function draftProblems(draft: Profile): string[] {
  return [
    !draft.name.trim() && 'Scrivi il nome di chi cerca lavoro (in «Chi sei»).',
    !draft.location.searchWhere.trim() && 'Scrivi la città o il paese dove cercare lavoro (in «Dove»).',
  ].filter((p): p is string => Boolean(p));
}

/**
 * Did a save change what the AI reads to score, so the postings already scored may deserve a new look? Not a rename
 * (the name only fills the explanations), the search words, the alerts or the home address
 */
export function scoringChanged(a: Profile, b: Profile): boolean {
  const pick = (p: Profile) => JSON.stringify([
    // The trip's costs (#267) aren't read by the AI: only the ways to get there
    p.notes, p.languages, p.hours, p.shiftsOk, p.travel && [p.travel.modes, p.travel.remoteOnly], p.cvFiles, p.birthYear, p.naspi,
    p.has,
    p.tracks.map((t) => [t.id, t.label, t.priority]), p.location.label, p.location.allowedPlaces, p.location.blockedPlaces,
    p.location.allowRemote,
  ]);
  return pick(a) !== pick(b);
}

/** The message after a save, with what the save started and what to know (the home not found, a source paused) */
export function savedText(searchStarted: boolean, notes: readonly (string | null | undefined)[] = []): string {
  return [searchStarted ? 'Salvato. Nuova ricerca avviata.' : 'Salvato.', ...notes].filter(Boolean).join(' ');
}

/** How long «Salvato» stays in the bar: about 4 seconds, longer when it has more to read */
export const savedShownFor = (text: string): number => Math.min(12_000, Math.max(4_000, text.length * 60));

/** The rows of the bar at the bottom of Profilo, top to bottom */
export type SaveBarRow = 'edits' | 'saved' | 'send-best' | 'rescore' | 'result';

/**
 * What the bar shows, whatever part is open: the edits not saved yet (and nothing else meanwhile); else «✓ Salvato» for a few
 * seconds, the questions a save raises (alerts just switched on: the best recent postings now? What the AI reads
 * changed: score the postings again?) until they are answered, and the answer's result. Nothing: no bar
 */
export function saveBarRows(s: {
  dirty: boolean;
  saved?: boolean;
  askSendBest?: boolean;
  askRescore?: boolean;
  result?: boolean;
}): SaveBarRow[] {
  if (s.dirty) return ['edits'];
  const rows: [SaveBarRow, boolean | undefined][] = [
    ['saved', s.saved], ['send-best', s.askSendBest], ['rescore', s.askRescore], ['result', s.result],
  ];
  return rows.filter(([, on]) => on).map(([row]) => row);
}

/**
 * Where the keyboard focus goes after the bar changed, so it isn't lost on the page itself: only when it was lost, and
 * it was in the bar (or a button of the bar asked for it, giving way to its result). The bar while it is still there
 * («Salva» became «✓ Salvato», «Non ora» took its question away); once the bar is gone (the «✓ Salvato» seconds or a
 * result over, «Annulla le modifiche»), the part on screen in Profilo's index (or the way back to it). Null: leave it where it is
 */
export function barFocusAfter(s: { asked: boolean; wasInBar: boolean; lost: boolean; barThere: boolean }): 'bar' | 'tab' | null {
  if (!s.lost || !(s.asked || s.wasInBar)) return null;
  return s.barThere ? 'bar' : 'tab';
}

// ---- «Come ti sposti»: the hours for the bus and the train -------------------------------------------------------

/** Which bus timetable Monday to Friday follows */
export const PERIOD_LABEL: Record<WeekdayPeriod, string> = {
  'weekday-school': 'Periodo di scuola',
  'weekday-holiday': 'Estate e vacanze di scuola',
};

const time = (t: string) => t.replace(/^0(\d)/, '$1');
const span = (s: Shift) => `${time(s.start)}–${time(s.end)}`;
const shifts = (s: Shifts) => `tempo pieno ${span(s.fullTime)}, part-time ${span(s.partTime)}`;
const sameShift = (a: Shift, b: Shift) => a.start === b.start && a.end === b.end;

/** The working hours in three short lines, shown instead of eight time fields until «Cambia» is pressed */
export function commuteSummary(c: Commute): string[] {
  // Profiles saved before the weekend hours existed: the same as on weekdays
  const weekend = c.weekend ?? { fullTime: c.fullTime, partTime: c.partTime };
  const same = sameShift(weekend.fullTime, c.fullTime) && sameShift(weekend.partTime, c.partTime);
  return [
    `Lunedì–venerdì: ${shifts(c)}.`,
    `Sabato e domenica: ${same ? 'gli stessi orari' : shifts(weekend)}.`,
    `Orari degli autobus: ${PERIOD_LABEL[c.day].toLowerCase()}.`,
  ];
}

// ---- «Avvisi»: where and which postings go to Telegram -----------------------------------------------------------

/**
 * «Usa un canale invece della chat privata» opens unfolded: a channel is in use, the profile's own or the one of
 * Impostazioni. Not for a private chat (a positive id), nor right after it is unlinked
 */
export const channelInUse = (chatId: string | undefined, configured: boolean): boolean =>
  !isPrivateChat(chatId) && (Boolean(chatId) || configured);

export type ScoreChoice = 'great' | 'ok' | 'custom';

/** The threshold in the words of the cards: only «Molto adatto», «Adatto» too, or a score picked by hand */
export const SCORE_CHOICES: readonly { id: ScoreChoice; label: string; min?: number }[] = [
  { id: 'great', label: `Solo «${SCORE_LABEL.high}» (punteggio da ${SCORE_GREAT})`, min: SCORE_GREAT },
  { id: 'ok', label: `Anche «${SCORE_LABEL.mid}» (punteggio da ${SCORE_OK})`, min: SCORE_OK },
  { id: 'custom', label: 'Scegli il punteggio…' },
];

/** The choice a saved threshold reads as */
export const scoreChoiceOf = (min: number): ScoreChoice => (min === SCORE_GREAT ? 'great' : min === SCORE_OK ? 'ok' : 'custom');

/** «da 70 · Adatto»: a threshold picked by hand, with the word a card shows for that score */
export const scoreWords = (min: number): string => `da ${min} · ${SCORE_LABEL[scoreLevel(min)]}`;

// ---- «Cosa l'AI ha imparato dai tuoi voti»: how often it learns -------------------------------------------------

/** The choices of «Impara dai tuoi voti»: off, or after so many new ratings */
export const RELEARN_CHOICES: readonly number[] = [0, 5, RELEARN_EVERY, 20];

/** Its options, the one saved included when it is none of the usual (a number from before, or from a file) */
export function relearnOptions(current: number): { value: number; label: string }[] {
  const values = RELEARN_CHOICES.includes(current) ? RELEARN_CHOICES : [...RELEARN_CHOICES, current].sort((a, b) => a - b);
  return values.map((n) => ({
    value: n,
    label: n === 0 ? 'Mai' : `${n === 1 ? 'A ogni voto' : `Ogni ${n} voti`}${n === RELEARN_EVERY ? ' (consigliato)' : ''}`,
  }));
}

// ---- «Parole da escludere» -------------------------------------------------------------------------------------

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * A preset that a broader word already ticked covers («solo provvigioni» under «provvigion*»): that word, as shown
 * («provvigion…»). None when the broader one is off, or when this one is ticked too (it can still be taken away)
 */
export function coveredBy(preset: ExcludePreset, words: readonly string[]): string | undefined {
  const { within } = preset;
  if (!within || words.some((w) => same(w, preset.word)) || !words.some((w) => same(w, within))) return undefined;
  return within.replace(/\*$/, '…');
}

/**
 * «Lingua degli annunci» (#260): the languages left out once `lang` is ticked (read) or not, in their own order. Nothing
 * left out is the default: every posting goes on to the AI
 */
export function languagesSkipped(skipped: readonly PostingLanguage[], lang: PostingLanguage, read: boolean): PostingLanguage[] {
  return POSTING_LANGUAGES.filter((l) => (l === lang ? !read : skipped.includes(l)));
}

/** «Inglese», for the language's checkbox */
export const languageLabel = (lang: PostingLanguage): string => LANGUAGE_NAME[lang].replace(/^./, (c) => c.toUpperCase());
