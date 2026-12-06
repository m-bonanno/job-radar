import { LANGUAGE_NAME, WORK_MODE_LABEL } from '../../../../shared/pay.ts';
import type { Match } from '../api.ts';

// The fixed tags of a card (#212): how the job is done, whether the employer is in Italy or abroad, and the language
// of the posting, so they are seen before the card is opened. The server works them out (workTags.ts).

export interface WorkTag {
  key: 'mode' | 'country' | 'language';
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

/** The tags, in this order: how, where, the language; only the ones known */
export function workTags(m: Pick<Match, 'workMode' | 'country' | 'language'>): WorkTag[] {
  const tags: WorkTag[] = [];
  if (m.workMode) tags.push({ key: 'mode', text: WORK_MODE_LABEL[m.workMode], tip: MODE_TIP[m.workMode] });
  if (m.country) tags.push(countryTag(m.country));
  if (m.language) {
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
