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

/** A text from outside with at most 30 marks on a letter: no language needs as many («Stream-Safe Text Format», UAX #15) */
export const fewMarks = (text: string): string => text.replace(/(\p{M}{30})\p{M}+/gu, '$1');

/** Longest description kept of a posting, in characters: the AI reads the first 5,000 */
export const MAX_TEXT = 20_000;

/** A text; of one longer than `max`, its beginning and «…» */
export const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}…` : text);

/**
 * A posting's description, then its short fields («Tipo di impiego: Part-time»). When the two are too long, only the
 * description is cut (never to less than half of the text, however long the fields)
 */
export function withFields(description: string, fields: string): string | undefined {
  const room = MAX_TEXT - fields.length - 2;
  const text = fields && description.length > room ? clip(description, Math.max(room - 1, MAX_TEXT / 2)) : description;
  return [text, fields].filter(Boolean).join('\n\n') || undefined;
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

/** A text matched as itself inside a regular expression («S.p.A.», «(MI)») */
export const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The town a location starts with ("Rho" of "Rho (MI)", "Rho, Lombardia", "Rho · Ibrido"), normalized */
export const townOf = (location: string | null | undefined): string => normalize((location ?? '').split(/[,(·]/)[0] ?? '');

/** Place names that are everyday words in a posting too ("in centro", "zona stazione"): never taken for the place */
export const COMMON_PLACE_WORDS = new Set([
  'centro', 'centro storico', 'stazione', 'porta', 'borgo', 'villa', 'colle', 'monte', 'piano', 'ponte', 'pila', 'olmo',
  'casa', 'chiesa', 'castello', 'mercato', 'fiera', 'periferia', 'collina', 'lago', 'mare', 'campagna', 'zona industriale',
]);
/** Words before a name that make it a street ("Via Bettola", "V.le Monza"), not the place */
const STREET_BEFORE = new Set([
  'via', 'v', 'viale', 'v le', 'piazza', 'p', 'zza', 'p za', 'piazzale', 'p le', 'strada', 'str', 'corso', 'c so', 'largo', 'l go', 'vicolo',
]);

/** What comes before a place, even one written in small letters ("cerco barista a monza", "sede di lavoro: monza") */
const PLACE_BEFORE = /(?:^|\P{L})(?:ad?|zona|(?:sede|luogo)(?: di lavoro)?(?: di| a)?)[^\p{L}\p{N}]*$/iu;

/**
 * Whether a text names a place: not a street called like it ("Viale Monza" is in Milano) nor an everyday word ("opera nel
 * settore" is not Opera, "in un centro commerciale"). An accent more or less is the same name ("Cantu'" is Cantù), but
 * for the two towns that are then another word ("però" is not Pero, "metà" is not Meta)
 */
export function namesPlace(text: string, place: string): boolean {
  const words = normalize(place).split(' ');
  const name = /^(?:pero|meta)$/.test(words.join(' ')) ? `${words[0]}(?!['’])`
    : words.map((w) => w.replace(/./g, '$&\\p{M}?')).join('[^\\p{L}\\p{N}]+');
  if (!words[0]) return false;
  const nfd = text.normalize('NFD');
  return [...nfd.matchAll(new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${name}(?![\\p{L}\\p{M}\\p{N}])`, 'giu'))].some((m) => {
    const before = nfd.slice(Math.max(0, m.index - 30), m.index);
    const last = normalize(before).split(' ');
    // A line or a sentence that ends there is no street («Colloqui in corso. Monza»)
    if (!/(?:\p{L}{4}[.:;!?]|\n)\s*$/u.test(before) && [last.at(-1)!, last.slice(-2).join(' ')].some((w) => STREET_BEFORE.has(w))) return false;
    return m[0] !== m[0].toLowerCase() || PLACE_BEFORE.test(before) || /^\s*\(\p{L}{2}\)/u.test(nfd.slice(m.index + m[0].length));
  });
}

/** A district, village or town with its position (OpenStreetMap: areas.ts) */
export interface PlacePoint {
  name: string;
  lat: number;
  lon: number;
}

/**
 * The one place of `places` (districts and villages of the area) a posting names: in the title, else in the text.
 * Null when it names none or several (a list of towns says where candidates may live, not where the work is). Never
 * the job's own town, or a name inside a longer one that is named too ("Lambro" in "Ponte Lambro").
 */
export function namedPlace<P extends { name: string }>(title: string, text: string | null | undefined, places: P[], ownTown: string): P | null {
  const own = normalize(ownTown);
  const candidates = places.filter((p) => {
    const n = normalize(p.name);
    return n.length >= 4 && n !== own && !COMMON_PLACE_WORDS.has(n);
  });
  const named = (t: string): P[] => {
    const s = ` ${normalize(t)} `;
    const hits = candidates.filter((p) => s.includes(` ${normalize(p.name)} `) && namesPlace(t, p.name));
    const names = hits.map((p) => normalize(p.name));
    const kept = hits.filter((p, i) => !names.some((o, j) => j !== i && o !== names[i] && ` ${o} `.includes(` ${names[i]} `)));
    return kept.filter((p, i) => kept.findIndex((q) => normalize(q.name) === normalize(p.name)) === i);
  };
  const inTitle = named(title);
  if (inTitle.length) return inTitle.length === 1 ? inTitle[0]! : null;
  const inText = named(text ?? '');
  return inText.length === 1 ? inText[0]! : null;
}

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

/** Groups of three words two texts of one posting may differ by: three words changed (a date, a number…), three each */
const OTHER_GROUPS = 9;

/**
 * Whether two texts can be one posting's: the shorter (a site's excerpt, a repost) is in the longer but for a few words,
 * or one is missing
 */
export function mayBeSameText(a: string | null | undefined, b: string | null | undefined): boolean {
  const groups = (text: string | null | undefined) => {
    const words = normalize(text ?? '').split(' ');
    return words.slice(2).map((w, i) => `${words[i]} ${words[i + 1]} ${w}`);
  };
  const [shorter, longer] = [groups(a), groups(b)].sort((x, y) => x.length - y.length) as [string[], string[]];
  const known = new Set(longer);
  return shorter.filter((g) => !known.has(g)).length <= OTHER_GROUPS;
}
