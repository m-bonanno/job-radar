import type { PostingLanguage } from '../../../shared/types.ts';
import { normalize } from './text.ts';

// The language a posting is written in (#212), from marker words, with no AI call: the card's language tag, the
// lists' language filter, and the profile's rule that leaves out postings in a language the person doesn't read (#260).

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
