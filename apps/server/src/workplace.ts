import {
  assumedShift, DEFAULT_COMMUTE, inboxCutoff, isStaffingAgency, parseHHMM, PLACE_MIN_SCORE, showDistance,
} from '../../../shared/rules.ts';
import { CLOUD_REFUSED, CloudBusyError, CloudChangedError, CloudKeyError } from './aiErrors.ts';
import { fullTextFrom } from './fulltext.ts';
import { wakeScorer } from './pipeline.ts';
import type { Itinerary, TransitDay, Workplace } from '../../../shared/types.ts';
import { nearKey, placesAround, placesNear } from './areas.ts';
import { cloudReady, usesCloud } from './cloudAi.ts';
import { branchSearchable, checkCompany, findBranch, LOOKUP_VERSION, lookupDue } from './company.ts';
import {
  getCompanyInfo, getJob, getMatch, getPlace, getWorkplaceRow, keepPostingAddress, matchesForDistance, normalize, setBusMinutes, setCompanySite,
  setDistance, setFullText, setInterviewPoint, setJobPlace, setPostingAddress, storedInterview, unscoredWorkplaces, workplaceCandidates, type WorkplaceRow,
} from './db.ts';
import { broadcast } from './events.ts';
import {
  coordsOf, haversineKm, homeCoords, jobDistance, locateHome, MAPS_DOWN, nominatim, osmEnabled, placeCoords, PROVINCE, type Coords,
  type Distance, type MapPriority,
} from './geo.ts';
import { log } from './log.ts';
import { aiSetup } from './models.ts';
import { askJson, BadAnswer, isExcerpt, LlmTransientError, onCloud, withoutAi, withProfileLlm } from './scorer.ts';
import { USER_AGENT } from './config.ts';
import { REMOTE } from './filters.ts';
import { readCapped, RefusedHostError, safeFetch } from './net.ts';
import { readPage } from './pages.ts';
import { COMMON_PLACE_WORDS, mayHaveStreet, mentionsPlace, namedPlace, STREET, townOf, type PlacePoint } from './text.ts';
import { getProfile, listProfiles, saveProfile } from './profiles.ts';
import { localDay } from './time.ts';
import { route } from './transit/router.ts';
import { loadNetwork, type Network } from './transit/timetable.ts';
import type { Profile } from './types.ts';

// Where the work is, for "Come arrivare", most reliable first:
// 1. manual:  an address the user typed on the job;
// 2. company: the company on OpenStreetMap, when it has one place in the town (not a chain's branches, not
//             staffing agencies: their office isn't the workplace);
// 3. posting: an address written in the posting (its text, and the original page unless it is LinkedIn),
//             picked by the profile's AI but kept only when it appears word for word in the text;
// 4. site:    the address the employer's own website writes (its footer, with postcode and town), for an employer
//             the map doesn't know (not a chain's: its site names the head office), placed on the map near the job;
// 5. branch:  the employer's shop on OpenStreetMap nearest the district or village the posting names
//             ("Punto vendita di Santa Giulia"), for a chain or a business the map doesn't place in the town;
// 6. area:    the centre of that district or village, else of the job's town (approximate).
// Only the addresses of workplaces and interviews, company names, place names and the job's own URL go out; the home
// position never does.

export interface ResolvedWorkplace extends Workplace, Coords {}

/** Remote work has no workplace to find */
export const isRemote = (row: { title: string; location: string | null }) =>
  REMOTE.test(normalize(row.location ?? '')) || REMOTE.test(normalize(row.title));

/**
 * Pages never read, not even from a link the user adds by hand (manual.ts): LinkedIn (its terms forbid it, and its
 * text is already in the DB; lnkd.in is its short link), Jooble's own pages (its terms allow the API only), and the
 * links of freehire and Adzuna: they are redirects that count a click for the employer, and a robot reading them
 * would count fake ones (freehire already sends the whole text). Given to safeFetch as `refuse`, so a link that only
 * redirects there is not followed either. Other sites are read once, saying who we are.
 */
const NEVER_READ = /(^|\.)(linkedin\.com|lnkd\.in|jooble\.org|freehire\.me|adzuna\.[a-z.]+)$/i;
export const neverRead = (host: string): boolean => NEVER_READ.test(host.replace(/\.$/, ''));

/** Not read automatically either: ClicLavoro Veneto's offer pages, read whole by its source already, naming no address */
const notRead = (host: string): boolean => neverRead(host) || /(^|\.)cliclavoroveneto\.it$/i.test(host.replace(/\.$/, ''));

/** Text of the original posting page, read once with the project's User-Agent ('' when not allowed or not text) */
async function pageText(url: string): Promise<string> {
  let res: Response;
  try {
    res = await safeFetch(url, { headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'it' }, timeoutMs: 15_000, refuse: notRead });
  } catch (err) {
    if (err instanceof RefusedHostError) return '';
    throw err;
  }
  if (!res.ok) return '';
  if (!/html|text\/plain/.test(res.headers.get('content-type') ?? '')) return '';
  return readPage('posting', await readCapped(res, 3_000_000));
}

/** The last page read: a posting asked about again, once its AI works again, doesn't open it a second time */
let lastPage = { url: '', text: '' };

/**
 * The workplace address written in the posting, as written, or null. The LLM only points at it:
 * the answer is kept when it appears verbatim in the text and looks like a street address.
 */
async function postingAddress(row: WorkplaceRow): Promise<string | null> {
  let page = '';
  try {
    if (lastPage.url !== row.url) lastPage = { url: row.url, text: await pageText(row.url) };
    page = lastPage.text;
  } catch (err) {
    log('[workplace] page', row.url, err instanceof Error ? err.message : err);
  }
  // The source had only an excerpt and the page has the whole posting: the AI reads it again, once
  const full = row.full_text === 1 ? null : fullTextFrom(row.source, row.description, page);
  if (full) {
    const profiles = setFullText(row.job_id, full);
    log(`[workplace] ${row.job_id}: full text read from its page (${full.length} characters), scored again for ${profiles.length} profile(s)`);
    wakeScorer();
  }
  const text = [row.description ?? '', page].filter(Boolean).join('\n\n---\n\n');
  if (!mayHaveStreet(normalize(text))) return null; // no street word at all: nothing to find
  // No map to place it on: an AI on the internet, paid by the question, isn't asked now
  if (onCloud() && !osmEnabled()) throw new Error(MAPS_DOWN);
  const answer = await askJson<{ found: boolean; address: string }>(
    'You read an Italian job posting and copy the street address of the place where the job is done, exactly as '
    + 'written in the text (street type, name, house number, and the town if written next to it). Rules: copy it '
    + 'character for character; never complete, correct or guess an address, never answer from memory; ignore '
    + 'addresses of staffing agencies, recruiting offices, registered offices elsewhere or where to send a CV unless '
    + 'the text says the work is done there; if no such address is written, answer found=false with an empty address.',
    `Company: ${row.company ?? 'n/a'}\nJob location: ${row.location ?? 'n/a'}\nTitle: ${row.title}\n\nTEXT:\n${text.slice(0, 12_000)}`,
    'workplace_address',
    {
      type: 'object',
      properties: { found: { type: 'boolean' }, address: { type: 'string', maxLength: 160 } },
      required: ['found', 'address'],
    },
    200,
  );
  const address = answer.address?.trim();
  if (!answer.found || !address) return null;
  const a = normalize(address);
  // Word for word in the text, and a street (not "Milano" or a company name)
  if (a.length < 8 || !normalize(text).includes(a) || !STREET.test(a)) {
    log(`[workplace] ${row.job_id}: address "${address}" not kept (not verbatim or not a street)`);
    return null;
  }
  return address;
}

/** The questions to an AI on the internet about an address, under way, by posting */
const asking = new Map<string, Promise<string | null>>();

/**
 * The address a posting writes, read by the profile's AI. One on the internet is paid by the question: whoever needs the
 * same posting meanwhile («Come arrivare» for another day, the loop) waits for that answer, and a posting it won't answer
 * about, or answers badly about twice, has none. When it stops (its key, its company busy), the loop asks again once it
 * works; after a request refused as wrong (400), which may be the account's fault, at the next start
 */
async function readAddress(row: WorkplaceRow, profileId: string, priority: MapPriority): Promise<string | null> {
  const ask = () => withProfileLlm(profileId, { priority }, () => postingAddress(row));
  if (!usesCloud(profileId)) return ask();
  const answer = asking.get(row.job_id) ?? ask().finally(() => asking.delete(row.job_id));
  asking.set(row.job_id, answer);
  try {
    return await answer;
  } catch (err) {
    if (err instanceof CloudKeyError || err instanceof CloudBusyError || err instanceof CloudChangedError) tried.delete(triedKey(profileId, row, true));
    if (err instanceof BadAnswer || (err instanceof Error && err.message === CLOUD_REFUSED)) return null;
    throw err;
  }
}

/**
 * What the map calls the parts of an address: those that say the town, and those inside one. Never the province, which
 * has the name of its chief town: «Via Roma 12, Viterbo» finds every village around it whose number 12 is on the map
 */
const TOWN_PARTS = ['postcode', 'city', 'town', 'village'];
const DISTRICT_PARTS = ['hamlet', 'suburb', 'quarter', 'neighbourhood'];

/** How far the place a job names may be from its workplace, km; and the middle of a province from its towns (Livorno: 85) */
const NEAR_KM = 25;
const PROVINCE_KM = 90;

/**
 * Geocode a workplace address: as written, then with the job's town; must be near the job's area. For a job that names
 * only its province (`near`: the middle), anywhere in it, if the map puts the address in the town or postcode it writes
 */
export async function geocodeWork(address: string, row: Pick<WorkplaceRow, 'location'>, near: Coords | null, priority: MapPriority = 'background'): Promise<Coords | null> {
  const town = (row.location ?? '').split(/[,(]/)[0]!.trim();
  const wide = PROVINCE.test(town);
  const queries = [address];
  if (town && !mentionsPlace(address, town)) queries.push(`${address}, ${town}`);
  for (const q of queries) {
    const hit = (await nominatim(q, 1, undefined, priority, wide))[0];
    const c = coordsOf(hit);
    // The province by one of its words, for «Provincia di Monza» is «Monza e Brianza» on the map, which has a few under
    // «province» (Massa-Carrara) and Aosta's only as its region
    const { state, province = state, county = province, ...parts } = hit?.address ?? {};
    const inProvince = wide && TOWN_PARTS.some((part) => mentionsPlace(address, parts[part] ?? ''))
      && normalize(county).split(' ').some((word) => word.length > 3 && mentionsPlace(town, word));
    if (c && (!near || haversineKm(c, near) <= (inProvince ? PROVINCE_KM : NEAR_KM))) return c;
  }
  return null;
}

/** Words of a town's name that people leave out: «Reggio Calabria», «Ostia» */
const LITTLE_WORDS = /^(\w\w?|(de|ne|su|a)l(l[aeo]?)?|dei|degli|lido)$/;
/** A saint, often typed as «S.» */
const SAINT = /^san(t[ao]?)?$/;

/**
 * Whether words name one of these towns: in full, its little words aside, or spaced in another way («San Remo»). By the
 * beginning of its name, with or without its saint, only a chief town («Ascoli») or one near the job («San Donato»), if
 * that isn't its province's name too: «Lodi» isn't Lodi Vecchio, nor «Vittoria» a Santa Vittoria far away
 */
const namesTown = (words: string[], towns: string[], province: string, near: boolean): boolean => towns.some((town) => {
  const typed = (word: string) => words.includes(word) || (SAINT.test(word) && words.includes('s'));
  const ofProvince = (word: string) => province.split(' ').includes(word);
  const name = town.split(' ').filter((word) => !LITTLE_WORDS.test(word));
  if (!name.length) return typed(town);
  const first = name.find((word) => !SAINT.test(word)) ?? town;
  return name.every(typed) || (typed(first) && (name.every(ofProvince) || (near && !ofProvince(first))))
    || (town.length > 4 && words.join('').includes(town.replaceAll(' ', '')));
});

/**
 * What is inside the building, after its number or a comma («Via Scala 5» is a street): with it the map finds nothing, or
 * a town near there (Piano di Sorrento)
 */
const FLOOR = String.raw`(\d{1,2}|[ivx]+|terra|rialzato|ammezzato|(sem)?interrato|primo|secondo|terzo|quarto|quinto|sesto|settimo|ottavo|ultimo)`;
const INDOORS = new RegExp(String.raw`((?<=\d\s?\/?\w{0,3})|(?=\s*[,;(–-]))([\s,;(–-]*\b(al\s+)?(piano\s+${FLOOR}|${FLOOR}\s?[°º^'’]?\s*piano(?!\s+(di|${FLOOR})\b)|sc(ala|\.)\s*([a-z]|\d{1,2})|int(erno|\.)?\s*\d{1,3})\b[°º^]?\)?)+`, 'gi');

/** The house number of a typed address: the last one that isn't a postcode, or «snc» where there is none */
const HOUSE_NUMBER = /[\s,]*\b(n[r.°]*\s*)?\d{1,4}(\s?\/\s?(\d+|bis|ter|quater|[a-z]\d{0,2})|\s?-\s?\d{1,4}|\s?[a-z])?\b(?!.*\b\d{1,4}\b)|[\s,]*\bs\.?n\.?c?\b\.?/i;

/**
 * The street of a typed address, up to its number or a comma, else one word: never the town, though many have the name of
 * one («Corso Lodi 20», in Milan, finds a stop in Lodi)
 */
const TYPED_STREET = /\b(via|v\.|viale|v\.le|corso|c\.so|piazza(le)?|p\.(zz?a|le)|largo|l\.go|vicolo|strada)\s+([^\d,;()–-]+(?=[\d,;()–-])|\S+)/i;

/**
 * An address typed by the user: in the town it names, else in the job's, which people often leave out; with its number,
 * else only its street. The map answers a street alone with the first of that name in Italy, and a town it doesn't
 * find there with one of its province, or with something else («Via Garibaldi, Rho»: a metro line in Milan): so an
 * answer is kept only in a place that was named. Null when not found
 */
export async function geocodeManual(written: string, row: Pick<WorkplaceRow, 'location'>, profile: Profile): Promise<Coords | null> {
  const typed = written.replace(INDOORS, '');
  const town = (row.location ?? '').split(/[,(·]/)[0]!.trim().replace(PROVINCE, '');
  const near = row.location ? await placeCoordsMaybe(row.location, profile, 'user') : null;
  /** The map's answers. Forty, the most it gives: of the Via Verdi of a province, the one in its chief town may be the eleventh */
  const ask = async (question: string) => (await nominatim(question, 40, undefined, 'user', true)).flatMap((hit) => {
    const at = coordsOf(hit);
    if (!at) return [];
    const km = near ? haversineKm(at, near) : Infinity;
    const close = km <= NEAR_KM;
    const parts = (names: string[]) => names.map((name) => normalize(hit.address?.[name])).filter(Boolean);
    const province = normalize(hit.address?.county);
    /** Its district only near the job, and in full: «Milano» isn't Segrate's «Milano Due». Every town has a «Centro» */
    const isIn = (words: string[]) => namesTown(words, parts(TOWN_PARTS), province, close)
      || (close && parts(DISTRICT_PARTS).some((district) => !COMMON_PLACE_WORDS.has(district) && mentionsPlace(words.join(' '), district)));
    /** What was typed besides the street, and of it the words that may be a town */
    const said = normalize(typed).split(' ');
    const street = normalize(`${TYPED_STREET.exec(typed)?.[0] ?? ''} ${hit.address?.road ?? ''}`);
    for (const word of new Set(street.split(' '))) if (said.includes(word)) said.splice(said.indexOf(word), 1);
    const places = said.filter((word) => word.length > 3 && !STREET.test(word) && !mentionsPlace(hit.name ?? '', word));
    const named = isIn(said);
    return [{
      at, close, named,
      /** The job's own town, before others with the same beginning: «Busto» for a job in Busto Arsizio isn't Busto Garolfo */
      ofJob: close && namesTown(normalize(town).split(' '), parts(TOWN_PARTS), province, false),
      /**
       * In the job's town, with no other one typed. Ostia is 26 km from the point of Rome; for «Provincia di Livorno» that
       * is the middle of the province, 85 km from the town
       */
      inTown: km <= (PROVINCE.test(row.location ?? '') ? PROVINCE_KM : 60) && isIn(normalize(town).split(' ')) && (named || !places.length),
      /** The job's town with its name cut short, not one far away: «Montecchio» for a job in Montecchio Maggiore */
      cutShort: !mentionsPlace(typed, town) && places.length > 0 && places.every((word) => mentionsPlace(town, word)),
    }];
  });
  for (const address of new Set([typed, typed.replace(HOUSE_NUMBER, '')])) {
    const named = (await ask(address)).filter((hit) => hit.named && (hit.close || !hit.cutShort));
    // Far away, only if it can be told which one: there are many «San Martino»
    const found = named.find((hit) => hit.ofJob) ?? named.find((hit) => hit.close) ?? (named.every((hit) => haversineKm(hit.at, named[0]!.at) <= 50) ? named[0] : undefined);
    if (found) return found.at;
    if (!near || !town || mentionsPlace(typed, town)) continue;
    const inTown = (await ask(`${address}, ${town}`)).find((hit) => hit.inTown);
    if (inTown) return inTown.at;
  }
  return null;
}

/** Where an interview is, when it isn't at the workplace (#377): its address as the person wrote it, asked to the map once */
export async function interviewPoint(row: WorkplaceRow, profile: Profile, address: string): Promise<ResolvedWorkplace | null> {
  let at = storedInterview(row.job_id, profile.id)?.point ?? null;
  if (!at) {
    at = await geocodeManual(address, row, profile);
    if (at) setInterviewPoint(row.job_id, profile.id, address, at);
  }
  return at && { address, source: 'manual', approximate: false, ...at };
}

/**
 * The best known workplace of a match. With `lookups` false only what is already stored is used
 * (no network, no LLM); 'user' when someone waits for it («Come arrivare»: the map at 1 request/s, the AI
 * before the scorer), 'background' for the background loop. Null when not even the area can be placed. `ai` false:
 * the profile has no AI at all (#230), or its AI on the internet can't answer now or isn't asked about this posting
 * (worthAsking), so its address isn't looked for (`posting_checked_at` stays unset: it is read later); the map lookups
 * that need no AI are done all the same.
 */
export async function resolveWorkplace(
  row: WorkplaceRow, profile: Profile, lookups: false | MapPriority, ai = true,
): Promise<ResolvedWorkplace | null> {
  if (row.work_lat !== null && row.work_lon !== null) {
    return { address: row.work_address, source: 'manual', approximate: false, lat: row.work_lat, lon: row.work_lon };
  }
  // Remote work: no workplace to look up
  if (isRemote(row)) return null;
  const agency = isStaffingAgency(row.company);
  if (row.company && !agency) {
    if (lookups) {
      const job = getJob(row.job_id);
      const check = job ? await checkCompany(job, profile.location.searchWhere, true, lookups) : null;
      if (check?.osm?.found && check.osm.coords) {
        return { address: check.osm.address ?? null, source: 'company', approximate: false, ...check.osm.coords };
      }
    } else if (row.company_found === 1 && row.company_lat !== null && row.company_lon !== null) {
      return { address: row.company_address, source: 'company', approximate: false, lat: row.company_lat, lon: row.company_lon };
    }
  }
  const area = row.location ? await placeCoordsMaybe(row.location, profile, lookups) : null;
  // The company check above has placed the employer or not, and read its website again when that was read before its
  // addresses were looked for; another request may have read the posting's address meanwhile
  if (lookups) row = getWorkplaceRow(row.job_id, profile.id) ?? row;
  if (row.posting_checked_at === null && lookups && ai) {
    try {
      // Kept before the map is asked for it: with the map down, only the map is asked again
      const address = row.posting_address ?? await readAddress(row, profile.id, lookups);
      if (address) keepPostingAddress(row.job_id, address);
      const coords = address ? await geocodeWork(address, row, area, lookups) : null;
      if (address && !coords) log(`[workplace] ${row.job_id}: "${address}" not found on the map`);
      setPostingAddress(row.job_id, coords ? address : null, coords);
      row = getWorkplaceRow(row.job_id, profile.id) ?? row;
    } catch (err) {
      // LLM or map down: tried again next time
      if (!(err instanceof LlmTransientError)) log('[workplace]', err instanceof Error ? err.message : err);
    }
  }
  if (row.posting_lat !== null && row.posting_lon !== null && row.posting_address) {
    return {
      address: row.posting_address, source: 'posting',
      // Without a house number it is somewhere along the street
      approximate: !/\d/.test(row.posting_address), lat: row.posting_lat, lon: row.posting_lon,
    };
  }
  // The address on the employer's own website, for an employer the map doesn't know
  if (row.company && !agency && row.company_key && row.company_found === 0) {
    if (lookups && sitePending(row) && row.site_addresses !== null) {
      try {
        await lookupSiteAddress(row, area, lookups);
        row = getWorkplaceRow(row.job_id, profile.id) ?? row;
      } catch (err) {
        // Map down: tried again next time
        log('[workplace] site address:', err instanceof Error ? err.message : err);
      }
    }
    if (row.company_site_lat !== null && row.company_site_lon !== null) {
      return { address: row.company_site_address, source: 'site', approximate: false, lat: row.company_site_lat, lon: row.company_site_lon };
    }
  }
  // The district or village the posting names: the employer's branch there, else its centre
  const place = await postingPlace(row, profile, lookups, area);
  if (place) {
    if (row.company && !agency) {
      let branch: { address: string | null; coords: Coords } | null = null;
      if (lookups) {
        const job = getJob(row.job_id);
        if (job) branch = await findBranch(job, profile.location.searchWhere, place, true, lookups);
      } else if (row.branch_found === 1 && row.branch_lat !== null && row.branch_lon !== null) {
        branch = { address: row.branch_address, coords: { lat: row.branch_lat, lon: row.branch_lon } };
      }
      if (branch) return { address: branch.address, source: 'branch', approximate: false, ...branch.coords };
    }
    return { address: place.name, source: 'area', approximate: true, lat: place.lat, lon: place.lon };
  }
  if (area) return { address: row.location, source: 'area', approximate: true, ...area };
  return null;
}

/**
 * Is the employer's website still to be looked at for an address? Read before its addresses were looked for (the
 * company check reads it again once), or with addresses the map hasn't been asked for. Only for an employer the
 * map doesn't know: one it knows is placed by the map, and a chain's site names its head office.
 */
export function sitePending(row: Pick<WorkplaceRow, 'company' | 'company_key' | 'company_found' | 'site_url' | 'site_addresses'
  | 'company_site_checked'>): boolean {
  if (!row.company || isStaffingAgency(row.company) || !row.company_key || row.company_found !== 0) return false;
  if (row.site_url !== null && row.site_addresses === null) return true;
  return row.site_addresses !== null && row.site_addresses !== '[]' && row.site_addresses !== row.company_site_checked;
}

/**
 * The first address on the employer's website the map places near the job (geocodeWork), stored on the employer; none
 * found is stored too, so the map is asked again only when the website says otherwise
 */
async function lookupSiteAddress(row: WorkplaceRow, area: Coords | null, priority: MapPriority): Promise<void> {
  const addresses = getCompanyInfo(row.company_key!)?.site?.addresses ?? [];
  const checked = JSON.stringify(addresses);
  for (const address of addresses) {
    const coords = await geocodeWork(address, row, area, priority);
    if (coords) {
      log(`[workplace] ${row.company}: placed at the address on its website`);
      return setCompanySite(row.company_key!, checked, address, coords);
    }
  }
  setCompanySite(row.company_key!, checked, null, null);
}

/**
 * The places a posting may name: the districts and villages of the job's own town first, when it isn't the
 * profile's (a name both have is then the job town's), then those of the profile's area
 */
export function placesFor(nearJob: readonly PlacePoint[], around: readonly PlacePoint[]): PlacePoint[] {
  return [...nearJob, ...around];
}

/**
 * The centres of jobs' towns whose districts aren't known yet, found by a pass without lookups: the background loop
 * looks one up per pass (workplaceStep). Keyed like the cache, so one lookup serves every job in that town.
 */
const nearPending = new Map<string, { centre: Coords; town: string }>();
/** Looked up since the app started (found or not): not again until it restarts */
const nearTried = new Set<string>();

/**
 * The district or village the posting names (namedPlace), stored on the job when it changes: of the job's own town
 * (`area`, its centre) or of the profile's area. Those come from the cache, or OpenStreetMap with `lookups` (the job
 * town's in the background only); without them, what the job has stored when the profile's area isn't known yet.
 */
async function postingPlace(row: WorkplaceRow, profile: Profile, lookups: false | MapPriority, area: Coords | null): Promise<PlacePoint | null> {
  const around = await placesAround(profile.location.searchWhere, profile.location.radiusKm, Boolean(lookups));
  if (!around.length) {
    return row.place_name && row.place_lat !== null && row.place_lon !== null ? { name: row.place_name, lat: row.place_lat, lon: row.place_lon } : null;
  }
  const town = (row.location ?? '').split(/[,(·]/)[0]?.trim() ?? '';
  let nearJob: PlacePoint[] = [];
  if (area && town && townOf(town) !== townOf(profile.location.searchWhere)) {
    // Looked up in the background only: «Come arrivare» doesn't wait for Overpass (the loop does it soon after)
    const near = await placesNear(area, town, lookups === 'background');
    if (near) nearJob = near;
    else if (!nearTried.has(nearKey(area))) nearPending.set(nearKey(area), { centre: area, town });
  }
  const place = namedPlace(row.title, row.description, placesFor(nearJob, around), town);
  if ((place?.name ?? null) !== row.place_name) setJobPlace(row.job_id, place);
  return place;
}

/**
 * Looks up the districts of one job town still unknown (found by the last pass), as a pass's one lookup: true when it
 * did. The postings there get the place they name at the next pass, from the cache.
 */
export async function lookupJobTown(): Promise<boolean> {
  if (!osmEnabled()) {
    nearPending.clear();
    return false;
  }
  for (const [key, { centre, town }] of nearPending) {
    nearPending.delete(key);
    if (nearTried.has(key)) continue;
    nearTried.add(key);
    await placesNear(centre, town, true);
    return true;
  }
  return false;
}

/** Centre of the job's town or district; without lookups only from the cache */
async function placeCoordsMaybe(location: string, profile: Profile, lookups: false | MapPriority): Promise<Coords | null> {
  if (lookups) return placeCoords(location, profile.location.vaguePlaces, lookups);
  const cached = getPlace(normalize(location));
  return cached?.found && cached.lat !== null && cached.lon !== null ? { lat: cached.lat, lon: cached.lon } : null;
}

const today = () => localDay(new Date());

export interface Trip2Work {
  outbound: Itinerary[];
  back: Itinerary[];
  outboundNote?: string;
  backNote?: string;
}

/**
 * Itineraries both ways for a day and hours; null when the timetable isn't imported. `outboundOnly`: to work only,
 * for the card's minutes (the way back is for «Come arrivare»). `on`: that very date (an interview's), instead of a
 * usual day of that kind: only the lines that run by then
 */
export function itineraries(
  profile: Profile, work: Coords, day: TransitDay, start: number, end: number, outboundOnly = false, on?: string,
): Trip2Work | null {
  const net = loadNetwork();
  const home = homeCoords(profile);
  if (!net || !home) return null;
  const when = { day, date: on ?? today(), exact: on !== undefined };
  const there = route(net, { from: { ...home, label: 'casa' }, to: { ...work, label: 'lavoro' }, ...when, time: start, mode: 'arrive' });
  if (outboundOnly) return { outbound: there.itineraries, back: [], outboundNote: there.note };
  const back = route(net, { from: { ...work, label: 'lavoro' }, to: { ...home, label: 'casa' }, ...when, time: end, mode: 'depart' });
  return { outbound: there.itineraries, back: back.itineraries, outboundNote: there.note, backNote: back.note };
}

let expired: { key: string; count: number } | undefined;

/**
 * How many of the network's trips have run out by `date` (some lines run only until a day): the only way the date
 * changes an itinerary (router.ts), so the card's bus minutes are worked out again only when it changes, not at
 * every midnight
 */
export function expiredTrips(net: Pick<Network, 'version' | 'trips'>, date: string): number {
  const key = `${net.version}|${date}`;
  if (expired?.key !== key) expired = { key, count: net.trips.filter((t) => t.validUntil !== undefined && t.validUntil < date).length };
  return expired.count;
}

/** What the card's "🚌 N min" was computed for: changes when anything it depends on changes */
function busKey(profile: Profile, work: Coords, partTime: boolean): string | null {
  const net = loadNetwork();
  const home = homeCoords(profile);
  if (!net || !home) return null;
  const shift = assumedShift(profile.commute, partTime);
  const day = profile.commute?.day ?? DEFAULT_COMMUTE.day;
  return [
    net.version, day, shift.start, shift.end, home.lat, home.lon, work.lat.toFixed(5), work.lon.toFixed(5), `x${expiredTrips(net, today())}`,
  ].join('|');
}

/** A match whose card changed: said at once (the background loop collects them, tellChanged) */
type Changed = (jobId: string) => void;

/**
 * Minutes of the recommended outbound itinerary with the usual hours, stored for the card. `changed` hears of the
 * cards that changed (each is sent to the pages at once by default)
 */
export function updateBusMinutes(
  profile: Profile, row: WorkplaceRow, work: ResolvedWorkplace,
  changed: Changed = (jobId) => broadcast('match', getMatch(jobId, profile.id)),
): void {
  // Without an address, the centre of the district the posting names or of another town is a fair estimate ("circa");
  // the centre of the candidate's own town too when home is far from it (showDistance), else it says nothing
  const area = work.source === 'area';
  const home = homeCoords(profile);
  const centreKm = home ? haversineKm(home, work) : null;
  if (area && !showDistance({ distanceKm: centreKm, distancePrecise: false, location: row.location, workArea: row.place_name }, profile)) {
    if (row.bus_minutes !== null) {
      setBusMinutes(row.job_id, profile.id, null, null);
      changed(row.job_id);
    }
    return;
  }
  const exact = busKey(profile, work, row.part_time === 1);
  const key = exact && area ? `area|${exact}` : exact;
  if (!key || key === row.bus_key) return;
  const shift = assumedShift(profile.commute, row.part_time === 1);
  const r = itineraries(profile, work, profile.commute?.day ?? DEFAULT_COMMUTE.day, parseHHMM(shift.start)!, parseHHMM(shift.end)!, true);
  const best = r?.outbound.find((it) => it.best) ?? r?.outbound[0];
  // Walking all the way can be the recommended way (a short walk beats a bus detour): the card says so
  const walk = best ? best.legs.every((l) => l.kind === 'walk') : false;
  setBusMinutes(row.job_id, profile.id, best?.minutes ?? null, key, walk);
  changed(row.job_id);
}

/** Distance from home to a workplace: precise unless it is only the area (a town's or district's centre) */
export function distanceTo(profile: Profile, work: ResolvedWorkplace): Distance | null {
  const home = homeCoords(profile);
  return home ? { km: Math.round(haversineKm(home, work) * 10) / 10, precise: work.source !== 'area' } : null;
}

/** Distance from home measured to the best known workplace, stored when it changed */
export function updateDistance(profile: Profile, row: WorkplaceRow, work: ResolvedWorkplace): void {
  const d = distanceTo(profile, work);
  if (!d || (row.distance_km === d.km && (row.distance_precise === 1) === d.precise)) return;
  setDistance(row.job_id, profile.id, d.km, d.precise);
}

/**
 * The distance of a match from what is stored, without network or LLM: the workplace the cards, «Come arrivare»
 * and the background loop use (an address typed, the company with one site, the posting's address, the shop near
 * the place it names, that place, the town). Else the town's centre, looked up if needed; null for remote work.
 * What scoring tells the AI and what a restart or a new home address recompute.
 */
export async function storedDistance(job: { id: string; title: string; location: string | null }, profile: Profile): Promise<Distance | null> {
  const row = getWorkplaceRow(job.id, profile.id);
  const work = row ? await resolveWorkplace(row, profile, false) : null;
  return work ? distanceTo(profile, work) : jobDistance(job, profile, null);
}

// One recompute at a time; a request during a run starts another one when it ends
const recomputing = new Map<string, Profile | undefined>();

/** Recompute every match's distance (a new home address, a restart) in the background, then tell the UI */
export async function recomputeDistances(profile: Profile): Promise<void> {
  if (recomputing.has(profile.id)) {
    recomputing.set(profile.id, profile);
    return;
  }
  recomputing.set(profile.id, undefined);
  try {
    for (const m of matchesForDistance(profile.id)) {
      const d = await storedDistance({ id: m.job_id, title: m.title, location: m.location }, profile);
      setDistance(m.job_id, profile.id, d?.km ?? null, d?.precise ?? false);
    }
    broadcast('jobs', { profileId: profile.id });
  } catch (err) {
    log('[workplace] distances:', err instanceof Error ? err.message : err);
  } finally {
    const again = recomputing.get(profile.id);
    recomputing.delete(profile.id);
    if (again) void recomputeDistances(again);
  }
}

/**
 * The distance from home of new postings that no AI will score (#225): scoring is what works it out otherwise. From
 * what is stored, as at start (the town's centre looked up once if needed, in the background); then the profile's
 * list again, so «Più vicini prima» and the cards have it.
 */
export async function distancesFor(profileId: string, jobIds: readonly string[]): Promise<void> {
  const profile = listProfiles().find((p) => p.id === profileId);
  if (!profile || !homeCoords(profile) || jobIds.length === 0) return;
  try {
    for (const id of jobIds) {
      const job = getJob(id);
      if (!job) continue;
      const d = await storedDistance(job, profile);
      setDistance(id, profileId, d?.km ?? null, d?.precise ?? false);
    }
    broadcast('jobs', { profileId });
  } catch (err) {
    log('[workplace] distances:', err instanceof Error ? err.message : err);
  }
}

/** At startup: a home address with no coordinates yet is looked up; then distances are brought up to date */
export async function initDistances(): Promise<void> {
  for (const { id } of listProfiles()) {
    // Read when its turn comes, and again once the map has answered: meanwhile people change and delete them
    let profile = getProfile(id);
    if (!profile?.home) continue;
    if (profile.home.lat === undefined) {
      const { home } = profile;
      const given = home.address; // locateHome writes coordinates its own way
      const warning = await locateHome(profile, undefined);
      if (warning) {
        log(`[geo] ${id}: ${warning}`);
        continue;
      }
      profile = getProfile(id);
      // Deleted, or given another home: what saved that has looked for it
      if (profile?.home?.address !== given || profile.home.lat !== undefined) continue;
      profile = { ...profile, home };
      saveProfile(profile);
      log(`[geo] ${id}: home located`);
    }
    await recomputeDistances(profile);
  }
}

// ---- background: workplaces and bus minutes of the good matches, and of a profile with no AI --------

/** Scored matches from here get their workplace looked up in the background (and Stato counts how their distances stand) */
const BACKGROUND_MIN_SCORE = PLACE_MIN_SCORE;
/** Looked up since the app started: not again until it restarts (a failed lookup leaves nothing stored) */
const tried = new Set<string>();
/**
 * What was looked up, and how: without an AI the posting's address isn't read, so a lookup made then doesn't count
 * once the profile has one (a model installed, an AI on the internet chosen, or working again); nor does one made on an
 * excerpt, once the whole text is there
 */
const triedKey = (profileId: string, row: Pick<WorkplaceRow, 'job_id' | 'full_text'>, ai: boolean) =>
  `${profileId}|${row.job_id}|${row.full_text}|${ai ? 'ai' : 'no-ai'}`;

/** Placed by its employer, which has one place on the map: resolveWorkplace goes no further (a staffing agency's office is no workplace) */
const atEmployer = (row: Pick<WorkplaceRow, 'company' | 'company_lat'>): boolean =>
  row.company !== null && row.company_lat !== null && !isStaffingAgency(row.company);

/**
 * Is there anything left to look up for this workplace, as resolveWorkplace would, stopping where it stops? The
 * employer on the map when it has a key and isn't a staffing agency (one that places it, again after a while), the
 * posting's address once, and when neither places it, the address on the employer's website, else its branch near the
 * place the posting names (each again when looked up the older way). An employer without a key was never checked when
 * the posting has no score (scoring is what checks it otherwise): once. Never for remote work, nor when the user typed
 * the address. `ai` false: no AI reads the posting's address now (#230), so it is not one to look up.
 */
export function needsLookup(row: Pick<WorkplaceRow, 'title' | 'location' | 'company' | 'company_key' | 'score' | 'work_lat' | 'posting_checked_at'
  | 'posting_lat' | 'company_checked_at' | 'company_lookup_v' | 'company_lat' | 'place_name' | 'branch_checked_at' | 'branch_lookup_v'
  | 'company_found' | 'site_url' | 'site_addresses' | 'company_site_checked' | 'company_site_lat'>, ai = true): boolean {
  if (row.work_lat !== null || isRemote(row)) return false;
  if (atEmployer(row)) return lookupDue(row.company_checked_at, row.company_lookup_v);
  const employer = row.company !== null && !isStaffingAgency(row.company);
  if (employer && (row.company_key === null ? row.score === null : row.company_checked_at === null || (row.company_lookup_v ?? 0) < LOOKUP_VERSION)) return true;
  if (row.posting_lat !== null) return false;
  // findBranch looks for none when the posting was published for another employer: the key is that one's
  const branchPending = employer && row.place_name !== null && branchSearchable(row.company!)
    && !!row.company_key?.startsWith(`${normalize(row.company!)}|`) && !(row.company_found === 0 && row.company_site_lat !== null)
    && (row.branch_checked_at === null || (row.branch_lookup_v ?? 0) < LOOKUP_VERSION);
  return (ai && row.posting_checked_at === null) || sitePending(row) || branchPending;
}

/**
 * One at a time, slowly (Nominatim allows 1 request/s, the LLM is shared with the scorer):
 * looks up the workplace of scored matches from score 50 and computes their bus minutes; for a profile with no AI at
 * all, of its unscored postings too (#230).
 */
export function startWorkplaces(profiles: () => Profile[], busy: () => boolean): void {
  const tick = async () => {
    try {
      if (!busy()) await workplaceStep(profiles());
    } catch (err) {
      log('[workplace]', err instanceof Error ? err.message : err);
    }
    setTimeout(tick, 20_000);
  };
  setTimeout(tick, 90_000);
}

/** Up to this many cards changed in one pass are sent one by one; more, and the pages load the list again */
export const EACH_MAX = 10;

/** The cards a pass changed, told to the pages: each, or the whole list of the profile when they are many */
export function tellChanged(profileId: string, jobIds: ReadonlySet<string>): void {
  if (jobIds.size > EACH_MAX) broadcast('jobs', { profileId });
  else for (const jobId of jobIds) broadcast('match', getMatch(jobId, profileId));
}

/** Lets the server answer requests between two rows: a route can take a while, and a pass can have hundreds */
const yieldToServer = () => new Promise<void>((done) => setImmediate(done));

/**
 * The lookup a pass makes, at most one: the first row found with the least `wait`. After those never looked up, and the
 * excerpts to complete (0), come the whole texts an AI on the internet hasn't read (1), for a profile that has just chosen
 * it has many, then the employers looked up the older way or long ago (2), for an update can mark hundreds at once
 */
interface NextLookup {
  profile: Profile;
  row: WorkplaceRow;
  ai: boolean;
  wait: number;
}

/**
 * The texts an AI on the internet, paid by the question, reads in the background: of the good postings still to see,
 * saved or applied, and with a map to place the address on (an excerpt's page is opened all the same, to complete it)
 */
const worthAsking = (row: WorkplaceRow): boolean => (row.score ?? 0) >= BACKGROUND_MIN_SCORE && (osmEnabled() || isExcerpt(row))
  && (row.user_state !== 'new' || row.first_seen_at >= inboxCutoff(Date.now()));

/**
 * The rows of one profile in a pass: distance and bus minutes from what is stored where nothing is left to look up
 * (or it was tried already, in the same mode); the row to look up is returned, among these and the one found before
 * (`next`). `ai`: can the profile's AI read a posting's text now?
 */
async function walk(profile: Profile, rows: WorkplaceRow[], ai: boolean, next: NextLookup | undefined): Promise<NextLookup | undefined> {
  const cloud = usesCloud(profile.id);
  const changed = new Set<string>();
  const note = (jobId: string) => changed.add(jobId);
  try {
    for (const listed of rows) {
      const known = await resolveWorkplace(listed, profile, false);
      // (it may have just stored the place the posting names)
      const row = getWorkplaceRow(listed.job_id, profile.id) ?? listed;
      const reads = ai && (!cloud || worthAsking(row));
      const pending = needsLookup(row, reads) && !tried.has(triedKey(profile.id, row, reads));
      const unread = reads && row.posting_checked_at === null && !atEmployer(row);
      const again = !unread && row.company_checked_at !== null && lookupDue(row.company_checked_at, row.company_lookup_v);
      const wait = again ? 2 : cloud && !isExcerpt(row) && !needsLookup(row, false) ? 1 : 0;
      if (pending && (!next || wait < next.wait)) next = { profile, row, ai: reads, wait };
      // Nothing to look up: distance and bus from what is stored (a lookup since, «Come arrivare»). Unless it is for the AI
      // on this computer, while a lookup waits too: those can be hundreds, one every 20 s, and the card has the town's bus
      // time meanwhile
      if (known && (!pending || !reads || cloud)) {
        updateDistance(profile, row, known);
        updateBusMinutes(profile, row, known, note);
      }
      await yieldToServer();
    }
  } finally {
    tellChanged(profile.id, changed);
  }
  return next;
}

/**
 * One pass of the background loop: the distance and bus minutes of what needs no lookup, and at most one lookup.
 * Every profile's scored matches come first, then the unscored postings of the profiles with no AI at all (#230):
 * those can be hundreds, each looked up once, and they never hold up the others.
 */
export async function workplaceStep(profiles: Profile[]): Promise<void> {
  const setup = await aiSetup();
  const noAi = new Set(withoutAi(profiles.map((p) => p.id), setup));
  const placed = profiles.filter((p) => homeCoords(p));
  let scored: NextLookup | undefined;
  for (const profile of placed) {
    // The posting's text is for the AI the profile chose. While one on the internet can't answer (its key, its monthly
    // limit), the address waits and the rest goes on
    const ai = usesCloud(profile.id) ? cloudReady(profile.id) : !setup;
    scored = await walk(profile, workplaceCandidates(profile.id, BACKGROUND_MIN_SCORE, LOOKUP_VERSION), ai, scored);
  }
  let unscored: NextLookup | undefined;
  for (const profile of placed.filter((p) => noAi.has(p.id))) unscored = await walk(profile, unscoredWorkplaces(profile.id), false, unscored);
  const next = scored ?? unscored;
  // The districts of a job's town come first: one query serves every posting there
  if (await lookupJobTown()) return;
  if (!next) return;
  const { profile, row, ai } = next;
  tried.add(triedKey(profile.id, row, ai));
  const work = await resolveWorkplace(row, profile, 'background', ai);
  if (!work) return;
  const fresh = getWorkplaceRow(row.job_id, profile.id) ?? row;
  const changed = new Set<string>();
  updateDistance(profile, fresh, work);
  updateBusMinutes(profile, fresh, work, (jobId) => changed.add(jobId));
  tellChanged(profile.id, changed);
}
