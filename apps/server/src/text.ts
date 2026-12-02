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
