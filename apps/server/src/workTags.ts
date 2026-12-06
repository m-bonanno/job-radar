import type { JobFacts, PostingLanguage, WorkMode } from '../../../shared/types.ts';
import { DEFAULT_VAGUE_PLACES, REMOTE, remoteAbroad } from './filters.ts';
import { normalize } from './text.ts';

// The fixed tags of a card (#212): how the job is done, whether the employer is in Italy or abroad, and the language
// the posting is written in. Worked out from what is already known (the posting's facts, the location, the text),
// with no AI call.

/** Whole-word match inside normalized text */
const mentions = (text: string, word: string) => ` ${text} `.includes(` ${word} `);

/** Said by the source: the location starts «Da remoto» (or says remote in other words) */
const remoteBySource = (location: string | null): boolean => REMOTE.test(normalize(location ?? ''));

/**
 * How the job is done: «Ibrido» when the posting says so (a hybrid job is often listed as remote), else remote when
 * the source says so, else what the posting says; null when nobody says. A source that lists the job as remote wins
 * over a posting the AI read as on site: «sede di Vicenza» often names the company's office, not where one works.
 */
export function workModeOf(facts: Pick<JobFacts, 'workMode'> | null, location: string | null): WorkMode | null {
  const stated = facts?.workMode ?? null;
  if (stated === 'ibrido') return 'ibrido';
  if (remoteBySource(location)) return 'remoto';
  return stated;
}

/** Areas a remote posting may name instead of a country, normalized */
const AREAS: [string[], string][] = [
  [['europe', 'europa', 'european union', 'unione europea', 'emea', 'eu'], 'Europa'],
  [['worldwide', 'anywhere', 'global', 'ovunque', 'tutto il mondo', 'world'], 'Tutto il mondo'],
];

/**
 * Where the employer is, for the card's tag: a foreign country named in the location («Spagna»), anywhere; for a
 * remote job also «Italia» when the location names Italy or one of its regions, or the area it is open to
 * («Europa», «Tutto il mondo»). Null when the location doesn't say: an Italian town needs no tag.
 */
export function countryOf(location: string | null, mode: WorkMode | null): string | null {
  if (!location) return null;
  const abroad = remoteAbroad(location, { remoteArea: 'it' });
  if (abroad) return abroad;
  if (mode !== 'remoto') return null;
  const loc = normalize(location);
  if (DEFAULT_VAGUE_PLACES.some((p) => mentions(loc, normalize(p)))) return 'Italia';
  return AREAS.find(([names]) => names.some((n) => mentions(loc, n)))?.[1] ?? null;
}

/**
 * Words that mark each language and no other of the five (normalized: no accents). Words two languages share
 * («con», «una», «del», «experience») are left out
 */
const MARKERS: Record<PostingLanguage | 'it', string[]> = {
  it: ['il', 'gli', 'della', 'delle', 'degli', 'dei', 'nella', 'nel', 'sono', 'siamo', 'che', 'per', 'lavoro', 'esperienza',
    'azienda', 'ricerca', 'offriamo', 'richiesta', 'anni', 'sede', 'contratto', 'candidato', 'conoscenza', 'e'],
  en: ['the', 'and', 'with', 'you', 'your', 'our', 'we', 'are', 'will', 'of', 'to', 'team', 'skills', 'work', 'role', 'is'],
  de: ['und', 'der', 'die', 'das', 'mit', 'wir', 'sie', 'fur', 'ist', 'ein', 'eine', 'bei', 'erfahrung', 'unternehmen', 'ihre'],
  fr: ['et', 'les', 'des', 'vous', 'nous', 'pour', 'avec', 'est', 'dans', 'sur', 'votre', 'notre', 'poste', 'entreprise'],
  es: ['y', 'los', 'las', 'para', 'nuestro', 'nuestra', 'experiencia', 'empresa', 'trabajo', 'somos', 'buscamos', 'tu'],
};
/** The beginning of the posting is enough to tell its language */
const READ_CHARS = 4000;
/** Fewer marker words than this: too short to tell */
const MIN_MARKERS = 8;

/**
 * The language the posting is written in, when it is English, German, French or Spanish (a hint that the job is
 * done in it); null for Italian, for a mix where Italian is not far behind, or a text too short to tell
 */
export function postingLanguage(text: string | null): PostingLanguage | null {
  const words = normalize((text ?? '').slice(0, READ_CHARS)).split(' ');
  const counts = new Map<string, number>();
  for (const w of words) counts.set(w, (counts.get(w) ?? 0) + 1);
  const score = (lang: PostingLanguage | 'it') => MARKERS[lang].reduce((n, w) => n + (counts.get(w) ?? 0), 0);
  const italian = score('it');
  let best: PostingLanguage | null = null;
  let most = 0;
  for (const lang of ['en', 'de', 'fr', 'es'] as const) {
    const n = score(lang);
    if (n > most) [best, most] = [lang, n];
  }
  return best && most >= MIN_MARKERS && most >= italian * 2 ? best : null;
}
