// Text helpers with no side effects (safe to import from tests)

/** Lowercase, strip accents and punctuation: used for dedup keys and keyword matching */
export function normalize(text: string | undefined): string {
  return (text ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** A street word in a normalized text ("via", "piazza", "loc", "zona industriale"…) */
export const STREET = /(?:^| )(via|viale|piazza|piazzale|strada|str|corso|largo|vicolo|localita|loc|frazione|fraz|vocabolo|voc|contrada|borgo|zona industriale)(?: |$)/;
// Common phrases that use those words without being an address ("contatti via email", "largo consumo")
const NOT_STREET = / via (e ?mail|mail|telefono|telefonica|whatsapp|chat|web|sms|pec|skype|teams|zoom|internet|social|posta)(?= |$)| (largo|grande) consumo(?= |$)/g;

/** Whether a normalized text may contain a street address (else there is no address to look for) */
export const mayHaveStreet = (normalized: string): boolean => STREET.test(` ${normalized} `.replace(NOT_STREET, ' '));

/** Whether a text names a place, as a whole word ("Perugia" in "Con Way Perugia - servizi", not in "perugiano") */
export function mentionsPlace(text: string, place: string): boolean {
  const p = normalize(place);
  return p !== '' && ` ${normalize(text)} `.includes(` ${p} `);
}

/** The town a location starts with ("Rho" of "Rho (MI)", "Rho, Lombardia", "Rho · Ibrido"), normalized */
export const townOf = (location: string | null | undefined): string => normalize((location ?? '').split(/[,(·]/)[0] ?? '');

/**
 * Opening words compared by textKey: a Jooble snippet (about 270 characters) holds 31-45; fewer would take a
 * publisher's standard opening and the title for the posting ("This position is listed on behalf of a partner…")
 */
const TEXT_KEY_WORDS = 30;

/**
 * A posting's title, town and the opening words of its text, normalized: the same posting published under another
 * name (a job board's copy of it, a company page's) has the same key; a chain's posting for another town hasn't.
 * Null when the text is too short to tell.
 */
export function textKey(title: string, location: string | null | undefined, description: string | null | undefined): string | null {
  const words = normalize(description ?? '').split(' ').filter(Boolean);
  if (words.length < TEXT_KEY_WORDS) return null;
  return `${normalize(title)}|${townOf(location)}|${words.slice(0, TEXT_KEY_WORDS).join(' ')}`;
}
