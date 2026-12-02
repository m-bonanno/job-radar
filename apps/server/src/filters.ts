import { normalize } from './text.ts';
import type { Profile } from './types.ts';
import type { RemoteArea } from '../../../shared/types.ts';

export const REMOTE = /\b(remote|da remoto|smart working|telelavoro|full remote)\b/;

interface FilterInput {
  title: string;
  company?: string | null;
  location?: string | null;
  description?: string | null;
}

/** Whole-word match of an (already normalized) place inside normalized text */
const mentions = (text: string, place: string) => place !== '' && ` ${text} `.includes(` ${place} `);

/**
 * Excluded keyword: whole words or a phrase ("porta a porta"); a trailing * matches any
 * ending ("provvigion*" matches "provvigione", "provvigioni").
 */
function hasKeyword(text: string, keyword: string): boolean {
  const prefix = keyword.trim().endsWith('*');
  const k = normalize(keyword);
  if (!k) return false;
  return prefix ? ` ${text}`.includes(` ${k}`) : mentions(text, k);
}

/** Locations too vague to judge (a whole region, "Italia"): left to the LLM. Compared after normalize() */
export const DEFAULT_VAGUE_PLACES = [
  'italia', 'italy', 'abruzzo', 'basilicata', 'calabria', 'campania', 'emilia romagna',
  'friuli venezia giulia', 'lazio', 'liguria', 'lombardia', 'marche', 'molise', 'piemonte',
  'puglia', 'sardegna', 'sicilia', 'toscana', 'trentino alto adige', 'umbria',
  "valle d'aosta", 'veneto',
];

// Countries a remote posting may name, as postings write them (Italian, English, local; normalized), with
// the remote area they belong to. Regions ("Europe", "worldwide") are not countries: left to the AI.
type CountryArea = Exclude<RemoteArea, 'it' | 'world'> | 'other';
const COUNTRIES: { label: string; area: CountryArea; names: string[]; codes?: string[] }[] = [
  { label: 'Stati Uniti', area: 'americas', names: ['stati uniti', 'united states', 'usa', 'u s a'], codes: ['us'] },
  { label: 'Canada', area: 'americas', names: ['canada'], codes: ['ca'] },
  { label: 'Messico', area: 'americas', names: ['messico', 'mexico'], codes: ['mx'] },
  { label: 'Brasile', area: 'americas', names: ['brasile', 'brazil', 'brasil'], codes: ['br'] },
  { label: 'Argentina', area: 'americas', names: ['argentina'], codes: ['ar'] },
  { label: 'Cile', area: 'americas', names: ['cile', 'chile'], codes: ['cl'] },
  { label: 'Colombia', area: 'americas', names: ['colombia'], codes: ['co'] },
  { label: 'Perù', area: 'americas', names: ['peru'], codes: ['pe'] },
  { label: 'Regno Unito', area: 'eu', names: ['regno unito', 'united kingdom', 'uk', 'inghilterra', 'england', 'scotland', 'scozia', 'wales'], codes: ['gb'] },
  { label: 'Irlanda', area: 'eu', names: ['irlanda', 'ireland'], codes: ['ie'] },
  { label: 'Francia', area: 'eu', names: ['francia', 'france'], codes: ['fr'] },
  { label: 'Spagna', area: 'eu', names: ['spagna', 'spain', 'espana'], codes: ['es'] },
  { label: 'Portogallo', area: 'eu', names: ['portogallo', 'portugal'], codes: ['pt'] },
  { label: 'Germania', area: 'eu', names: ['germania', 'germany', 'deutschland'], codes: ['de'] },
  { label: 'Austria', area: 'eu', names: ['austria', 'osterreich'], codes: ['at'] },
  { label: 'Svizzera', area: 'eu', names: ['svizzera', 'switzerland', 'schweiz', 'suisse'], codes: ['ch'] },
  { label: 'Paesi Bassi', area: 'eu', names: ['paesi bassi', 'olanda', 'netherlands', 'nederland'], codes: ['nl'] },
  { label: 'Belgio', area: 'eu', names: ['belgio', 'belgium', 'belgique'], codes: ['be'] },
  { label: 'Lussemburgo', area: 'eu', names: ['lussemburgo', 'luxembourg'], codes: ['lu'] },
  { label: 'Svezia', area: 'eu', names: ['svezia', 'sweden', 'sverige'], codes: ['se'] },
  { label: 'Norvegia', area: 'eu', names: ['norvegia', 'norway', 'norge'], codes: ['no'] },
  { label: 'Danimarca', area: 'eu', names: ['danimarca', 'denmark'], codes: ['dk'] },
  { label: 'Finlandia', area: 'eu', names: ['finlandia', 'finland'], codes: ['fi'] },
  { label: 'Polonia', area: 'eu', names: ['polonia', 'poland', 'polska'], codes: ['pl'] },
  { label: 'Repubblica Ceca', area: 'eu', names: ['repubblica ceca', 'czech republic', 'czechia'], codes: ['cz'] },
  { label: 'Romania', area: 'eu', names: ['romania'], codes: ['ro'] },
  { label: 'Grecia', area: 'eu', names: ['grecia', 'greece'], codes: ['gr'] },
  { label: 'Ungheria', area: 'eu', names: ['ungheria', 'hungary'], codes: ['hu'] },
  { label: 'Croazia', area: 'eu', names: ['croazia', 'croatia'], codes: ['hr'] },
  { label: 'Ucraina', area: 'eu', names: ['ucraina', 'ukraine'], codes: ['ua'] },
  { label: 'India', area: 'other', names: ['india'], codes: ['in'] },
  { label: 'Sudafrica', area: 'other', names: ['sudafrica', 'south africa'], codes: ['za'] },
  { label: 'Kenya', area: 'other', names: ['kenya'], codes: ['ke'] },
  { label: 'Nigeria', area: 'other', names: ['nigeria'], codes: ['ng'] },
  { label: 'Egitto', area: 'other', names: ['egitto', 'egypt'], codes: ['eg'] },
  { label: 'Marocco', area: 'other', names: ['marocco', 'morocco'], codes: ['ma'] },
  { label: 'Emirati Arabi Uniti', area: 'other', names: ['emirati arabi uniti', 'united arab emirates', 'uae', 'dubai'], codes: ['ae'] },
  { label: 'Israele', area: 'other', names: ['israele', 'israel'], codes: ['il'] },
  { label: 'Turchia', area: 'other', names: ['turchia', 'turkey', 'turkiye'], codes: ['tr'] },
  { label: 'Filippine', area: 'other', names: ['filippine', 'philippines'], codes: ['ph'] },
  { label: 'Pakistan', area: 'other', names: ['pakistan'], codes: ['pk'] },
  { label: 'Australia', area: 'other', names: ['australia'], codes: ['au'] },
  { label: 'Nuova Zelanda', area: 'other', names: ['nuova zelanda', 'new zealand'], codes: ['nz'] },
  { label: 'Giappone', area: 'other', names: ['giappone', 'japan'], codes: ['jp'] },
  { label: 'Cina', area: 'other', names: ['cina', 'china'], codes: ['cn'] },
  { label: 'Singapore', area: 'other', names: ['singapore'], codes: ['sg'] },
];

/**
 * The foreign country a remote posting names, when it is outside the profile's remote area (Italy unless
 * chosen otherwise), else null. A two-letter code counts only as the whole location ("fr").
 */
export function remoteAbroad(location: string, area: RemoteArea = 'it'): string | null {
  if (area === 'world') return null;
  const loc = ` ${normalize(location).replace(REMOTE, ' ')} `.replace(/\s+/g, ' ');
  const bare = loc.trim();
  // "Piazza di Spagna, Roma, Italia": a street, not the country
  if (loc.includes(' italia ') || loc.includes(' italy ')) return null;
  const country = COUNTRIES.find((c) => c.names.some((n) => loc.includes(` ${n} `)) || (c.codes ?? []).includes(bare));
  if (!country || country.area === area) return null;
  return country.label;
}

/**
 * Cheap rule checks run before the LLM. Returns a short Italian reason
 * (shown in the UI) when the job is rejected, or null when it passes.
 *
 * Area rules, in order:
 * 1. the job's location names an excluded place → rejected
 * 2. the location names an accepted place (or is remote) → OK, unless it is only a
 *    generic town (e.g. "Milano") and the description places the job in an excluded area
 * 3. vague locations (profile.location.vaguePlaces, default the regions and "Italia") → left to the LLM
 * 4. anything else → out of area
 */
export function filterJob(job: FilterInput, profile: Profile): string | null {
  const text = normalize([job.title, job.company, job.description].filter(Boolean).join(' '));
  for (const keyword of profile.exclude.keywords) {
    if (hasKeyword(text, keyword)) return `Escluso: contiene "${keyword.replace(/\*$/, '')}"`;
  }

  if (!job.location) return null;
  const loc = normalize(job.location);
  const blocked = (profile.location.blockedPlaces ?? []).filter((p) => normalize(p));
  const allowed = profile.location.allowedPlaces.filter((p) => normalize(p));

  const blockedHere = blocked.find((p) => mentions(loc, normalize(p)));
  if (blockedHere) return `Zona esclusa: ${blockedHere}`;

  const isRemote = REMOTE.test(loc) || REMOTE.test(normalize(job.title));
  // Remote, but for a country outside the profile's remote area (e.g. a US job for someone in Italy)
  const abroad = isRemote ? remoteAbroad(job.location, profile.location.remoteArea) : null;
  const abroadReason = abroad && ((profile.location.remoteArea ?? 'it') === 'it' ? `Da remoto ma all'estero: ${abroad}` : `Da remoto fuori dalla zona scelta: ${abroad}`);
  if (profile.travel?.remoteOnly) return !isRemote ? `Non da remoto: ${job.location}` : abroadReason || null;
  const allowedHere = allowed.filter((p) => mentions(loc, normalize(p)));
  const remote = profile.location.allowRemote && isRemote;
  if (!allowedHere.length && remote && abroadReason) return abroadReason;
  if (allowedHere.length || remote) {
    // "Milano" alone says nothing about the district: look for an excluded one in the text
    const desc = normalize(job.description ?? '');
    const blockedInText = blocked.find((p) => mentions(desc, normalize(p)));
    // (not for a job that passed only because it is remote)
    const onlyTown = allowedHere.length > 0
      && allowedHere.every((p) => normalize(p) === normalize(profile.location.searchWhere));
    if (blockedInText && onlyTown) return `Sede in zona esclusa: ${blockedInText}`;
    return null;
  }

  // Nothing left once the vague names are removed ("Umbria, Italia")
  let rest = ` ${loc} `;
  for (const place of profile.location.vaguePlaces ?? DEFAULT_VAGUE_PLACES) {
    const v = normalize(place);
    if (v) rest = rest.split(` ${v} `).join(' ');
  }
  if (rest.trim() === '') return null;
  return `Fuori zona: ${job.location}`;
}
