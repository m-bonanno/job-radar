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

/** Words a company's name carries on one job site and not on another: legal forms, the country */
const COMPANY_EXTRAS = new Set(['srl', 'srls', 'spa', 'snc', 'sas', 'sa', 'italia', 'italy']);

/** A company's name without them, normalized ("Eurospin Italia S.p.A." -> "eurospin"); the whole name if nothing is left */
export function companyCore(company: string): string {
  const name = normalize(company);
  const core = name.replace(/(?:^| )(?:s r l s|s r l|s p a|s n c|s a s)(?= |$)/g, ' ')
    .split(' ').filter((w) => w && !COMPANY_EXTRAS.has(w)).join(' ');
  return core || name;
}

/** A job title without the province code some job sites add at the end ("… Perugia (PG)"), normalized */
export const titleCore = (title: string): string => normalize(title.replace(/\s*\(\s*[A-Za-z]{2}\s*\)\s*$/, ''));

/**
 * Where a job is, to tell copies of a posting apart: its town, or for remote work the country it is open to
 * ("Da remoto · Bardi, Italy" -> "da remoto italy": a company's same remote role for another country is another opening)
 */
function placeKey(location: string | null | undefined): string {
  const remote = /^Da remoto(?: · (.*))?$/s.exec(location ?? '');
  return remote ? normalize(`da remoto ${(remote[1] ?? '').split(/[,;]/).at(-1)}`) : townOf(location);
}

/**
 * Same title, company and place = the same opening (another job site's copy, or the same posting seen again), however
 * each site writes the province or the company's legal form. Without a company nothing is merged (two "Commesso/a"
 * postings by unnamed shops are different jobs): the key is the job's own `id`. The town keeps a chain's branches apart.
 */
export function dedupKey(id: string, title: string, company: string | null | undefined, location: string | null | undefined): string {
  if (!company?.trim()) return id;
  return `${titleCore(title)}|${companyCore(company)}|${placeKey(location)}`;
}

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
