import { postingLanguage } from './postingLanguage.ts';
import { namesPlace, normalize, STREET, townOf } from './text.ts';
import type { Profile } from './types.ts';
import type { FilterResult, PostingLanguage, RemoteArea } from '../../../shared/types.ts';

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

// The names a posting uses for each language it can be told apart in, normalized (#287)
const LANGUAGE_NAMES: Record<PostingLanguage, string[]> = {
  en: ['english', 'inglese'],
  de: ['german', 'tedesco', 'deutsch'],
  fr: ['french', 'francese', 'francais'],
  es: ['spanish', 'spagnolo', 'espanol'],
};
/** Words that say a language is needed, not just named: fluent, native speaker, C1, «ottima conoscenza» (normalized) */
const NEEDED = 'fluent|fluente|fluenza|fluency|madrelingua|native speaker|bilingue|bilingual|fluido|c1|c2|b2|'
  + 'flie end|ottima conoscenza|buona conoscenza|eccellente conoscenza|conoscenza fluente|conoscenza avanzata|excellent knowledge|strong knowledge|proficient';

/**
 * The posting asks for the language: a need word next to its name, with at most one word between ("fluent German",
 * "tedesco fluente", "German (C1)", "ottima conoscenza dell'inglese"). A bare mention ("German is a plus") passes.
 * shortcut: two words apart or a list of needs ("conoscenza fluente della lingua inglese") stay with the AI, a name
 * after «madrelingua» or «buona conoscenza» on the same line is read as needed even where it says a plus; upgrade with
 * a real grammar when it misfires.
 */
function needsLanguage(text: string, lang: PostingLanguage): boolean {
  const names = `(?:${LANGUAGE_NAMES[lang].join('|')})`;
  return new RegExp(`\\b(?:${NEEDED}) (?:[a-z0-9]+ )?${names}\\b|\\b${names} (?:[a-z0-9]+ )?(?:${NEEDED})\\b`).test(text);
}

/** Locations too vague to judge (a whole region, "Italia"): left to the LLM. Compared after normalize() */
export const DEFAULT_VAGUE_PLACES = [
  'italia', 'italy', 'abruzzo', 'basilicata', 'calabria', 'campania', 'emilia romagna',
  'friuli venezia giulia', 'lazio', 'liguria', 'lombardia', 'marche', 'molise', 'piemonte',
  'puglia', 'sardegna', 'sicilia', 'toscana', 'trentino alto adige', 'umbria',
  "valle d'aosta", 'veneto',
];

// Countries a remote posting may name, as postings write them (Italian, English, local; normalized), with
// the remote area they belong to, their ISO codes, and big cities that postings (freehire) write without
// the country. Regions ("Europe", "worldwide") are not countries: left to the AI. Codes and cities that are
// also Italian places are left out ("Bergamo, BG" is not Bulgaria, "Anversa degli Abruzzi" not Belgium).
type CountryArea = Exclude<RemoteArea, 'it' | 'world'> | 'other';
const COUNTRIES: { label: string; area: CountryArea; names: string[]; codes?: string[]; cities?: string[] }[] = [
  {
    label: 'Stati Uniti', area: 'americas', names: ['stati uniti', 'united states', 'usa', 'u s a'], codes: ['us'],
    cities: ['new york', 'san francisco', 'los angeles', 'chicago', 'boston', 'seattle', 'austin', 'denver', 'miami', 'atlanta'],
  },
  { label: 'Canada', area: 'americas', names: ['canada'], codes: ['ca'], cities: ['toronto', 'montreal', 'vancouver'] },
  { label: 'Messico', area: 'americas', names: ['messico', 'mexico'], codes: ['mx'] },
  { label: 'Brasile', area: 'americas', names: ['brasile', 'brazil', 'brasil'], codes: ['br'], cities: ['sao paulo', 'rio de janeiro'] },
  { label: 'Argentina', area: 'americas', names: ['argentina'], codes: ['ar'], cities: ['buenos aires'] },
  { label: 'Cile', area: 'americas', names: ['cile', 'chile'], codes: ['cl'] },
  { label: 'Colombia', area: 'americas', names: ['colombia'], codes: ['co'], cities: ['bogota', 'medellin'] },
  { label: 'Perù', area: 'americas', names: ['peru'], codes: ['pe'] },
  { label: 'Uruguay', area: 'americas', names: ['uruguay'], codes: ['uy'], cities: ['montevideo'] },
  { label: 'Venezuela', area: 'americas', names: ['venezuela'] },
  { label: 'Ecuador', area: 'americas', names: ['ecuador'], codes: ['ec'] },
  { label: 'Bolivia', area: 'americas', names: ['bolivia'] },
  { label: 'Paraguay', area: 'americas', names: ['paraguay'], codes: ['py'] },
  { label: 'Costa Rica', area: 'americas', names: ['costa rica'] },
  { label: 'Guatemala', area: 'americas', names: ['guatemala'], codes: ['gt'] },
  { label: 'Repubblica Dominicana', area: 'americas', names: ['repubblica dominicana', 'dominican republic'], codes: ['do'] },
  { label: 'Porto Rico', area: 'americas', names: ['porto rico', 'portorico', 'puerto rico'] },
  {
    label: 'Regno Unito', area: 'eu', names: ['regno unito', 'united kingdom', 'uk', 'inghilterra', 'england', 'scotland', 'scozia', 'wales'],
    codes: ['gb'], cities: ['london', 'londra', 'manchester', 'birmingham', 'edinburgh', 'edimburgo', 'glasgow', 'bristol', 'leeds'],
  },
  { label: 'Irlanda', area: 'eu', names: ['irlanda', 'ireland'], codes: ['ie'], cities: ['dublin', 'dublino'] },
  {
    label: 'Francia', area: 'eu', names: ['francia', 'france'], codes: ['fr'],
    cities: ['paris', 'parigi', 'lyon', 'lione', 'marseille', 'marsiglia', 'toulouse', 'bordeaux', 'lille', 'nantes', 'strasbourg', 'strasburgo'],
  },
  {
    label: 'Spagna', area: 'eu', names: ['spagna', 'spain', 'espana'], codes: ['es'],
    cities: ['madrid', 'barcelona', 'valencia', 'sevilla', 'seville', 'siviglia', 'malaga', 'bilbao'],
  },
  { label: 'Portogallo', area: 'eu', names: ['portogallo', 'portugal'], codes: ['pt'], cities: ['lisbon', 'lisboa', 'lisbona'] },
  {
    label: 'Germania', area: 'eu', names: ['germania', 'germany', 'deutschland'], codes: ['de'],
    cities: ['berlin', 'berlino', 'munich', 'munchen', 'monaco di baviera', 'hamburg', 'amburgo', 'frankfurt', 'francoforte',
      'koln', 'cologne', 'stuttgart', 'stoccarda', 'dusseldorf', 'leipzig', 'lipsia'],
  },
  { label: 'Austria', area: 'eu', names: ['austria', 'osterreich'], codes: ['at'], cities: ['vienna', 'wien', 'graz', 'salzburg', 'salisburgo'] },
  {
    label: 'Svizzera', area: 'eu', names: ['svizzera', 'switzerland', 'schweiz', 'suisse'], codes: ['ch'],
    cities: ['zurich', 'zurigo', 'geneva', 'geneve', 'ginevra', 'basel', 'basilea', 'lausanne', 'losanna'],
  },
  {
    label: 'Paesi Bassi', area: 'eu', names: ['paesi bassi', 'olanda', 'netherlands', 'nederland'], codes: ['nl'],
    cities: ['amsterdam', 'rotterdam', 'the hague', 'den haag', 'utrecht', 'eindhoven'],
  },
  { label: 'Belgio', area: 'eu', names: ['belgio', 'belgium', 'belgique'], codes: ['be'], cities: ['brussels', 'bruxelles', 'brussel', 'antwerp', 'antwerpen', 'gent', 'ghent'] },
  { label: 'Lussemburgo', area: 'eu', names: ['lussemburgo', 'luxembourg'], codes: ['lu'] },
  { label: 'Svezia', area: 'eu', names: ['svezia', 'sweden', 'sverige'], codes: ['se'], cities: ['stockholm', 'stoccolma', 'gothenburg', 'goteborg', 'malmo'] },
  { label: 'Norvegia', area: 'eu', names: ['norvegia', 'norway', 'norge'], codes: ['no'], cities: ['oslo', 'bergen'] },
  { label: 'Danimarca', area: 'eu', names: ['danimarca', 'denmark'], codes: ['dk'], cities: ['copenhagen', 'copenaghen', 'kobenhavn', 'aarhus'] },
  { label: 'Finlandia', area: 'eu', names: ['finlandia', 'finland'], codes: ['fi'], cities: ['helsinki'] },
  { label: 'Islanda', area: 'eu', names: ['islanda', 'iceland'], cities: ['reykjavik'] },
  { label: 'Estonia', area: 'eu', names: ['estonia', 'eesti'], codes: ['ee'], cities: ['tallinn', 'tartu'] },
  { label: 'Lettonia', area: 'eu', names: ['lettonia', 'latvia', 'latvija'], codes: ['lv'], cities: ['riga'] },
  { label: 'Lituania', area: 'eu', names: ['lituania', 'lithuania', 'lietuva'], cities: ['vilnius', 'kaunas'] },
  {
    label: 'Polonia', area: 'eu', names: ['polonia', 'poland', 'polska'], codes: ['pl'],
    cities: ['warsaw', 'warszawa', 'varsavia', 'krakow', 'cracovia', 'wroclaw', 'gdansk', 'poznan', 'lodz'],
  },
  { label: 'Repubblica Ceca', area: 'eu', names: ['repubblica ceca', 'czech republic', 'czechia'], codes: ['cz'], cities: ['prague', 'praha', 'praga', 'brno'] },
  { label: 'Slovacchia', area: 'eu', names: ['slovacchia', 'slovakia', 'slovensko'], codes: ['sk'], cities: ['bratislava', 'kosice'] },
  { label: 'Slovenia', area: 'eu', names: ['slovenia', 'slovenija'], cities: ['ljubljana', 'lubiana', 'maribor'] },
  { label: 'Romania', area: 'eu', names: ['romania'], codes: ['ro'], cities: ['bucharest', 'bucarest', 'bucuresti', 'cluj', 'timisoara', 'iasi'] },
  { label: 'Bulgaria', area: 'eu', names: ['bulgaria'], cities: ['plovdiv'] },
  { label: 'Grecia', area: 'eu', names: ['grecia', 'greece'], codes: ['gr'], cities: ['athens', 'atene', 'thessaloniki', 'salonicco'] },
  { label: 'Cipro', area: 'eu', names: ['cipro', 'cyprus'], codes: ['cy'], cities: ['limassol', 'larnaca'] },
  { label: 'Malta', area: 'eu', names: ['malta'], cities: ['sliema', 'st julians'] },
  { label: 'Ungheria', area: 'eu', names: ['ungheria', 'hungary'], codes: ['hu'], cities: ['budapest'] },
  { label: 'Croazia', area: 'eu', names: ['croazia', 'croatia'], codes: ['hr'], cities: ['zagreb', 'zagabria'] },
  { label: 'Serbia', area: 'eu', names: ['serbia', 'srbija'], codes: ['rs'], cities: ['belgrade', 'belgrado', 'beograd', 'novi sad'] },
  { label: 'Bosnia ed Erzegovina', area: 'eu', names: ['bosnia', 'bosnia ed erzegovina', 'bosnia and herzegovina'], cities: ['sarajevo'] },
  { label: 'Montenegro', area: 'eu', names: ['montenegro'], cities: ['podgorica'] },
  { label: 'Albania', area: 'eu', names: ['albania'], cities: ['tirana'] },
  { label: 'Macedonia del Nord', area: 'eu', names: ['macedonia del nord', 'north macedonia'], codes: ['mk'], cities: ['skopje'] },
  { label: 'Kosovo', area: 'eu', names: ['kosovo'], codes: ['xk'], cities: ['pristina'] },
  { label: 'Moldavia', area: 'eu', names: ['moldavia', 'moldova'], codes: ['md'], cities: ['chisinau'] },
  { label: 'Ucraina', area: 'eu', names: ['ucraina', 'ukraine'], codes: ['ua'], cities: ['kyiv', 'kiev', 'lviv', 'kharkiv', 'odesa', 'odessa'] },
  { label: 'Bielorussia', area: 'eu', names: ['bielorussia', 'belarus'], codes: ['by'], cities: ['minsk'] },
  { label: 'Russia', area: 'other', names: ['russia', 'russian federation'], codes: ['ru'], cities: ['moscow', 'mosca', 'saint petersburg', 'san pietroburgo'] },
  { label: 'Armenia', area: 'other', names: ['armenia'], codes: ['am'], cities: ['yerevan'] },
  { label: 'India', area: 'other', names: ['india'], codes: ['in'], cities: ['bangalore', 'bengaluru', 'mumbai', 'delhi', 'hyderabad', 'pune', 'chennai', 'noida', 'gurgaon', 'gurugram'] },
  { label: 'Sudafrica', area: 'other', names: ['sudafrica', 'south africa'], codes: ['za'], cities: ['cape town', 'johannesburg'] },
  { label: 'Kenya', area: 'other', names: ['kenya'], codes: ['ke'], cities: ['nairobi'] },
  { label: 'Nigeria', area: 'other', names: ['nigeria'], codes: ['ng'], cities: ['lagos'] },
  { label: 'Ghana', area: 'other', names: ['ghana'], codes: ['gh'], cities: ['accra'] },
  { label: 'Egitto', area: 'other', names: ['egitto', 'egypt'], codes: ['eg'], cities: ['il cairo'] },
  { label: 'Marocco', area: 'other', names: ['marocco', 'morocco'], codes: ['ma'], cities: ['casablanca', 'rabat'] },
  { label: 'Tunisia', area: 'other', names: ['tunisia'], cities: ['tunisi', 'tunis'] },
  { label: 'Emirati Arabi Uniti', area: 'other', names: ['emirati arabi uniti', 'united arab emirates', 'uae', 'dubai'], codes: ['ae'], cities: ['abu dhabi'] },
  { label: 'Arabia Saudita', area: 'other', names: ['arabia saudita', 'saudi arabia'], cities: ['riyadh', 'jeddah'] },
  { label: 'Qatar', area: 'other', names: ['qatar'], codes: ['qa'], cities: ['doha'] },
  { label: 'Israele', area: 'other', names: ['israele', 'israel'], codes: ['il'], cities: ['tel aviv'] },
  { label: 'Libano', area: 'other', names: ['libano', 'lebanon'], codes: ['lb'], cities: ['beirut'] },
  { label: 'Giordania', area: 'other', names: ['giordania', 'jordan'], codes: ['jo'], cities: ['amman'] },
  { label: 'Turchia', area: 'other', names: ['turchia', 'turkey', 'turkiye'], codes: ['tr'], cities: ['istanbul', 'ankara', 'izmir'] },
  { label: 'Filippine', area: 'other', names: ['filippine', 'philippines'], codes: ['ph'], cities: ['manila', 'cebu'] },
  { label: 'Pakistan', area: 'other', names: ['pakistan'], codes: ['pk'], cities: ['karachi', 'lahore', 'islamabad'] },
  { label: 'Bangladesh', area: 'other', names: ['bangladesh'], codes: ['bd'], cities: ['dhaka'] },
  { label: 'Sri Lanka', area: 'other', names: ['sri lanka'], codes: ['lk'] },
  { label: 'Vietnam', area: 'other', names: ['vietnam', 'viet nam'], codes: ['vn'], cities: ['hanoi', 'ho chi minh'] },
  { label: 'Thailandia', area: 'other', names: ['thailandia', 'thailand'], codes: ['th'], cities: ['bangkok'] },
  { label: 'Malesia', area: 'other', names: ['malesia', 'malaysia'], codes: ['my'], cities: ['kuala lumpur'] },
  { label: 'Indonesia', area: 'other', names: ['indonesia'], codes: ['id'], cities: ['jakarta', 'giacarta'] },
  { label: 'Corea del Sud', area: 'other', names: ['corea del sud', 'south korea', 'korea'], cities: ['seoul'] },
  { label: 'Taiwan', area: 'other', names: ['taiwan'], codes: ['tw'], cities: ['taipei'] },
  { label: 'Hong Kong', area: 'other', names: ['hong kong'], codes: ['hk'] },
  { label: 'Australia', area: 'other', names: ['australia'], codes: ['au'], cities: ['sydney', 'melbourne', 'brisbane', 'perth'] },
  { label: 'Nuova Zelanda', area: 'other', names: ['nuova zelanda', 'new zealand'], codes: ['nz'], cities: ['auckland', 'wellington'] },
  { label: 'Giappone', area: 'other', names: ['giappone', 'japan'], codes: ['jp'], cities: ['tokyo', 'osaka'] },
  { label: 'Cina', area: 'other', names: ['cina', 'china'], codes: ['cn'], cities: ['shanghai', 'beijing', 'pechino', 'shenzhen'] },
  { label: 'Singapore', area: 'other', names: ['singapore'], codes: ['sg'] },
];

/** Italian province codes ("Bergamo, BG"): after a comma they are never read as a country's code */
export const PROVINCES = new Set(`ag al an ao ap aq ar at av ba bg bi bl bn bo br bs bt bz ca cb ce ch ci cl cn co cr cs ct cz en fc fe
  fg fi fm fo fr ge go gr im is kr lc le li lo lt lu mb mc me mi mn mo ms mt na no nu og or ot pa pc pd pe pg pi pn po pr ps
  pt pu pv pz ra rc re rg ri rm rn ro sa si so sp sr ss su sv ta te tn to tp tr ts tv ud va vb vc ve vi vr vs vt vv`.split(/\s+/));

/** The places of the profile's area: their mention says the location is in Italy */
export type RemoteWhere = Partial<Pick<Profile['location'], 'remoteArea' | 'searchWhere' | 'allowedPlaces'>>;

/**
 * The foreign country a remote posting names, when it is outside the profile's remote area (Italy unless
 * chosen otherwise), else null. A country's name counts anywhere in the location. A two-letter code counts as
 * the whole location ("fr"), or after the last comma ("Tallinn, EE") unless it is an Italian province code
 * ("Bergamo, BG"); a big foreign city counts when written alone ("Berlin"). Codes after a comma and cities
 * are not read when the location names an Italian place: the profile's town and places, or a region.
 */
export function remoteAbroad(location: string, where: RemoteWhere = {}): string | null {
  const area = where.remoteArea ?? 'it';
  if (area === 'world') return null;
  const whole = normalize(location);
  // "Piazza di Spagna, Roma, Italia": a street, not the country
  if (mentions(whole, 'italia') || mentions(whole, 'italy')) return null;
  // Each comma-separated part without "Da remoto" and without a street ("Via Londra 5": not the city)
  const parts = location.split(',').map((part) => {
    const p = normalize(part).replace(REMOTE, ' ').replace(/\s+/g, ' ').trim();
    const street = STREET.exec(p);
    return street ? p.slice(0, street.index).trim() : p;
  });
  const loc = ` ${parts.filter(Boolean).join(' ')} `;
  const bare = loc.trim();
  const italian = [where.searchWhere ?? '', ...(where.allowedPlaces ?? []), ...DEFAULT_VAGUE_PLACES]
    .some((p) => mentions(whole, normalize(p)));
  const last = !italian && parts.length > 1 ? parts.at(-1)! : '';
  const byCode = (code: string) => code === bare || (code === last && !PROVINCES.has(code));
  const country = COUNTRIES.find((c) => c.names.some((n) => loc.includes(` ${n} `)))
    ?? COUNTRIES.find((c) => (c.codes ?? []).some(byCode))
    ?? (italian ? undefined : COUNTRIES.find((c) => (c.cities ?? []).some((n) => loc.includes(` ${n} `))));
  if (!country || country.area === area) return null;
  return country.label;
}

/**
 * A place without the code of its province («Rho (MI)», «Rho - MI», «rho mi»): sites don't write it, or not that way.
 * «Provincia BG», «Municipio VI», «Roma VI» and «Arena Po» are whole names
 */
export function placeAlone(typed: string): string {
  const [, place = '', gap = '', code = ''] = /^(.*[^\s,(/–—-])([\s,(/–—-]+)([a-z]{2})\)?$/i.exec(typed) ?? [];
  const river = !gap.trim() && /^po$/i.test(code) && !(code === 'PO' && /[a-z]/.test(place));
  const whole = river || /(^|\s)roma vi$/i.test(typed) || /(^|\s)(di|prov\.?|provincia|municipio|zona)$/i.test(place);
  return PROVINCES.has(code.toLowerCase()) && !whole ? place : typed;
}

/**
 * Cheap rule checks run before the LLM. Returns the rule and the word or place that rejected the job (worded
 * for the UI by filterText, shared/rules.ts), or null when it passes.
 *
 * Area rules, in order:
 * 1. the job's location names an excluded place → rejected
 * 2. the location names an accepted place (or is remote) → OK, unless it is only a
 *    generic town (e.g. "Milano") and the description places the job in an excluded area
 * 3. vague locations (profile.location.vaguePlaces, default the regions and "Italia") → left to the LLM
 * 4. anything else → out of area
 */
export function filterJob(job: FilterInput, profile: Profile): FilterResult | null {
  const text = normalize([job.title, job.company, job.description].filter(Boolean).join(' '));
  for (const keyword of profile.exclude.keywords) {
    if (hasKeyword(text, keyword)) return { kind: 'keyword', value: keyword.replace(/\*$/, '') };
  }
  // The title (#287): one of the must-have words, and none of the words that discard it
  const title = normalize(job.title);
  const must = profile.exclude.titleMustHave ?? [];
  if (must.length && !must.some((w) => hasKeyword(title, w))) return { kind: 'title-missing', value: '' };
  const titleWord = (profile.exclude.titleWords ?? []).find((w) => hasKeyword(title, w));
  if (titleWord) return { kind: 'title-word', value: titleWord.replace(/\*$/, '') };
  // Written in a language the person doesn't read (#260). Italian, a mix and a text too short to tell always pass
  const skipped = profile.exclude.languages ?? [];
  const lang = skipped.length ? postingLanguage(job.description ?? null) : null;
  if (lang && skipped.includes(lang)) return { kind: 'language', value: lang };
  // Asks for a language the person doesn't read, written in any language (#287)
  const needed = skipped.length ? normalize([job.title, job.description].filter(Boolean).join(' ')) : '';
  const asked = skipped.find((l) => needed && needsLanguage(needed, l));
  if (asked) return { kind: 'foreign-language', value: asked };

  if (!job.location) return null;
  const loc = normalize(job.location);
  const blocked = (profile.location.blockedPlaces ?? []).filter((p) => normalize(p));
  const allowed = profile.location.allowedPlaces.filter((p) => normalize(p));

  // In capitals: a source may write the town in small letters, and only a street called like it is left out
  const blockedHere = blocked.find((p) => mentions(loc, normalize(p)) && namesPlace(job.location!.toUpperCase(), p));
  if (blockedHere) return { kind: 'blocked-place', value: blockedHere };
  // One typed with its province («Rho (MI)») is also the town a location starts with («Rho, Milano»), unless it is accepted
  const town = townOf(job.location);
  const blockedTown = allowed.some((p) => normalize(p) === town) ? undefined : blocked.find((p) => town === normalize(placeAlone(p)));
  if (blockedTown) return { kind: 'blocked-place', value: blockedTown };

  const isRemote = REMOTE.test(loc) || REMOTE.test(normalize(job.title));
  // Remote, but for a country outside the profile's remote area (e.g. a US job for someone in Italy)
  const abroad = isRemote ? remoteAbroad(job.location, profile.location) : null;
  const abroadReason: FilterResult | null = abroad
    ? { kind: (profile.location.remoteArea ?? 'it') === 'it' ? 'abroad' : 'outside-remote-area', value: abroad }
    : null;
  if (profile.travel?.remoteOnly) return !isRemote ? { kind: 'not-remote', value: job.location } : abroadReason;
  const allowedHere = allowed.filter((p) => mentions(loc, normalize(p)));
  const remote = profile.location.allowRemote && isRemote;
  if (!allowedHere.length && remote && abroadReason) return abroadReason;
  if (allowedHere.length || remote) {
    // "Milano" alone says nothing about the district: look for an excluded one in the text
    const desc = normalize(job.description ?? '');
    const blockedInText = blocked.find((p) => mentions(desc, normalize(p)) && namesPlace(job.description!, p));
    // (not for a job that passed only because it is remote)
    const onlyTown = allowedHere.length > 0
      && allowedHere.every((p) => normalize(p) === normalize(profile.location.searchWhere));
    if (blockedInText && onlyTown) return { kind: 'blocked-in-text', value: blockedInText };
    return null;
  }

  // Nothing left once the vague names are removed ("Umbria, Italia")
  let rest = ` ${loc} `;
  for (const place of profile.location.vaguePlaces ?? DEFAULT_VAGUE_PLACES) {
    const v = normalize(place);
    if (v) rest = rest.split(` ${v} `).join(' ');
  }
  if (rest.trim() === '') return null;
  return { kind: 'out-of-area', value: job.location };
}
