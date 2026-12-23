import { LANGUAGE_NAME, WORK_MODE_LABEL } from '../../../../shared/pay.ts';
import type { LanguageLevel, LanguageNeed, Match } from '../../../../shared/types.ts';

// The fixed tags of a card (#212): how the job is done, whether the employer is in Italy or abroad, the languages the
// posting asks for and the one it is written in, so they are seen before the card is opened. The server works out
// the first and the last (workTags.ts); the local AI reads the languages with the posting's other facts (facts.ts).

export interface WorkTag {
  /** 'mode', 'country', 'language' (the posting's), or 'lang-en' for each language asked */
  key: string;
  text: string;
  /** What it means, for the tooltip and screen readers */
  tip: string;
}

const MODE_TIP = {
  remoto: "Si lavora da remoto, come dice la fonte o l'annuncio.",
  ibrido: "In parte da remoto e in parte in sede, come dice l'annuncio.",
  sede: "Si lavora in sede, come dice l'annuncio.",
} as const;

/** «Italia», «Europa», «Tutto il mondo», or a foreign country */
function countryTag(country: string): WorkTag {
  if (country === 'Italia') return { key: 'country', text: 'Italia', tip: "L'annuncio è per l'Italia." };
  if (country === 'Europa') {
    return { key: 'country', text: 'Europa', tip: "Da remoto da tutta Europa: l'azienda può essere all'estero, e l'ambiente non italiano." };
  }
  if (country === 'Tutto il mondo') {
    return { key: 'country', text: 'Tutto il mondo', tip: "Da remoto da qualunque paese: l'azienda può essere all'estero, e l'ambiente non italiano." };
  }
  return { key: 'country', text: `Estero · ${country}`, tip: `L'azienda è all'estero (${country}): l'ambiente di lavoro probabilmente non è italiano.` };
}

const LEVEL_TEXT: Record<LanguageLevel, string> = {
  base: 'base (A1-A2)', buono: 'buono (B1-B2)', ottimo: 'ottimo (C1-C2, fluente)', madrelingua: 'madrelingua',
};
const capitalize = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
/** The languages asked shown on a card: the required ones first */
const CARD_LANGUAGES = 2;

/** «Inglese ottimo», «Inglese richiesto», «Tedesco gradito» (the level of a welcome one is in its tooltip) */
export function languageTag(need: LanguageNeed): WorkTag {
  const name = LANGUAGE_NAME[need.lang];
  const level = need.level ? `, livello ${LEVEL_TEXT[need.level]}` : '';
  const text = need.plus ? `${capitalize(name)} gradito` : `${capitalize(name)} ${need.level ?? 'richiesto'}`;
  const tip = need.plus ? `Gradito, non obbligatorio: ${name}${level}.` : `Richiesto dall'annuncio: ${name}${level}.`;
  return { key: `lang-${need.lang}`, text, tip };
}

/**
 * The languages the posting asks for, the required ones first. Italian only when the posting is written in another
 * language: an Italian posting that asks for it says nothing new
 */
export function languagesAsked(m: Pick<Match, 'language'> & { facts?: Match['facts'] }): LanguageNeed[] {
  const asked = (m.facts?.languages ?? []).filter((l) => l.lang !== 'it' || m.language !== null);
  return [...asked.filter((l) => !l.plus), ...asked.filter((l) => l.plus)];
}

/**
 * The tags, in this order: how, where, the languages asked (two at most on a card, all in «Tutti i dati»), the language
 * the posting is written in (unless it is asked already); only the ones known
 */
export function workTags(m: Pick<Match, 'workMode' | 'country' | 'language'> & { facts?: Match['facts'] }, all = false): WorkTag[] {
  const tags: WorkTag[] = [];
  if (m.workMode) tags.push({ key: 'mode', text: WORK_MODE_LABEL[m.workMode], tip: MODE_TIP[m.workMode] });
  if (m.country) tags.push(countryTag(m.country));
  const asked = languagesAsked(m);
  tags.push(...asked.slice(0, all ? asked.length : CARD_LANGUAGES).map(languageTag));
  if (m.language && !asked.some((l) => l.lang === m.language)) {
    const name = LANGUAGE_NAME[m.language];
    tags.push({ key: 'language', text: `Annuncio in ${name}`, tip: `L'annuncio è scritto in ${name}: probabilmente serve saperlo bene.` });
  }
  return tags;
}

/**
 * The location as the card writes it next to the tags: «Da remoto · Milano» → «Milano», and nothing when the rest
 * is only the country the tags already say («Da remoto · Italy»)
 */
export function placeText(location: string | null, tags: readonly WorkTag[]): string | null {
  if (!location) return null;
  const remote = /^Da remoto(?: · (.*))?$/s.exec(location);
  if (!remote || !tags.some((t) => t.key === 'mode')) return location;
  const rest = remote[1]?.trim() ?? '';
  if (!rest || (tags.some((t) => t.key === 'country') && /^(italy|italia)$/i.test(rest))) return null;
  return rest;
}
