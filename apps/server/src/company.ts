import { employerOf, isStaffingAgency, mayHideEmployer } from '../../../shared/rules.ts';
import { extractContacts } from '../../../shared/contacts.ts';
import type { CompanyInfo, JobFacts } from '../../../shared/types.ts';
import {
  addSite, addSiteAddresses, braveLeft, companyDomain, completeInfo, describeInfo, freeLookup, hasHeldResults, lookupCompanyInfo,
  type AboutContext, type Employer,
} from './about.ts';
import { braveDue, braveKey } from './settings.ts';
import {
  companyInfosLike, companyPostings, getCompany, getCompanyInfo, hidesEmployers, normalize, saveCompany, saveCompanyInfo, setJobBranchKey,
  setJobCompanyKey,
  type JobRow,
} from './db.ts';
import {
  coordsOf, haversineKm, nominatim, osmEnabled, placeCoords, viewboxAround, type Coords, type MapPriority, type NominatimHit,
} from './geo.ts';
import { REMOTE } from './filters.ts';
import { log } from './log.ts';
import { mentionsPlace, type PlacePoint } from './text.ts';

// Company background check from open data, used to spot vague or fake postings:
// - OpenStreetMap (Nominatim): is there a business with this name in the town?
//   Policy: max 1 request/second, identifying User-Agent, results cached (see geo.ts).
// - Who it is: its own website, Wikipedia, web search (about.ts), cached the same way.
// - Our own database: how many different postings this company published recently.

const CACHE_DAYS = 30;


export interface CompanyCheck {
  /** The employer (named in the posting, else the company field); null when the posting doesn't name it */
  name: string | null;
  /** Who published it for the employer (agency, recruiter, job platform), if not the employer */
  publisher: string | null;
  /** What the posting says about an employer it doesn't name */
  employerAbout: string | null;
  isAgency: boolean;
  osm: { found: boolean; name?: string | null; type?: string | null; address?: string | null; coords?: Coords | null } | null;
  info: CompanyInfo | null;
  recentPostings: { title: string; location: string | null }[];
  /** The publisher left the employer unnamed in a whole posting of its own too (hidesEmployers): the rules then
   * judge its excerpts like its whole postings (judge.ts) */
  hidesEmployers?: boolean;
}

function town(job: JobRow, fallback: string): string {
  return (job.location ?? fallback).split(/[,(]/)[0]!.trim() || fallback;
}

// Legal forms and filler words that say nothing about which company it is
const NOISE = new Set(['srl', 'srls', 'spa', 'snc', 'sas', 'sapa', 'scarl', 'scrl', 'soc', 'societa', 'di', 'del', 'della', 'e', 'the', 'group', 'gruppo', 'italia', 'italy']);
/**
 * Is this map entry named like the company? Legal forms, filler words and the town name
 * ("Canoa Club Bergamo" is not "Università di Bergamo") are ignored; short names don't count.
 */
export function sameName(company: string, osmName: string, where = ''): boolean {
  const skip = new Set([...NOISE, ...normalize(where).split(' ')]);
  const tokens = (name: string) => normalize(name).split(' ').filter((t) => t.length > 1 && !skip.has(t));
  const a = tokens(company);
  const b = tokens(osmName);
  const [as, bs] = [a.join(' '), b.join(' ')];
  if (as.length < 4 || bs.length < 4) return false;
  const [shorter, longer] = as.length <= bs.length ? [as, bs] : [bs, as];
  if (` ${longer} `.includes(` ${shorter} `)) return true;
  return a.some((t) => t.length >= 4 && b.includes(t));
}

// Streets, towns and areas share names with companies ("Via Rossi", "Rho"): not a business
const NOT_A_BUSINESS = new Set(['highway', 'boundary', 'place', 'landuse', 'natural', 'waterway', 'railway']);

/**
 * Lookups made with an older method are done again (v2 could pick a far-away branch; v3 picked one of a chain's
 * branches in the town; v4 could take an office in another town of the same province, and a network's offices with
 * different names for one place, #232)
 */
export const LOOKUP_VERSION = 5;
/** Is an employer, or a branch of it, to look up on the map: never done, done the older way, or more than CACHE_DAYS ago */
export const lookupDue = (checkedAt: string | null | undefined, version: number | null | undefined): boolean =>
  !checkedAt || (version ?? 0) < LOOKUP_VERSION || Date.now() - Date.parse(checkedAt) > CACHE_DAYS * 86_400_000;
/** Hits with the same name further apart than this (km) are a chain's branches, not one place */
const ONE_SITE_KM = 1;
/** A business found by name alone must be this close to the job's town or district centre (km) */
const NEAR_AREA_KM = 6;

/** Same name on the map, legal forms and filler words aside ("EuroSpin" and "Eurospin") */
const mapName = (name: string) => normalize(name).split(' ').filter((t) => !NOISE.has(t)).join(' ');

/** The towns a hit's address details name it in (city, town, village, municipality), normalized */
const townsOf = (h: NominatimHit) => {
  const a = h.address ?? {};
  return [a.city, a.town, a.village, a.municipality].filter((t): t is string => Boolean(t)).map(normalize);
};

/**
 * The employer's place among the hits of "<company>, <town>" (#232). Only hits in the job's town count: its address
 * details name the town, or it is within NEAR_AREA_KM of the town's centre (`area`). «Gabetti, Perugia» also
 * finds «Gabetti Todi», in the province of Perugia: not the workplace. The first one left is the place; it is a
 * chain (`several`: no one place is the workplace) when another one over ONE_SITE_KM away has its name, or names
 * the employer ("Gabetti Todi" and "Gabetti Perugia Centro" are one network's offices). Undefined: none in the town.
 */
export function pickInTown(
  company: string, where: string, area: Coords | null, hits: NominatimHit[],
): { hit: NominatimHit; several: boolean } | undefined {
  const town = normalize(where);
  const inTown = (h: NominatimHit) => {
    if (townsOf(h).includes(town)) return true;
    const c = coordsOf(h);
    return area !== null && c !== null && haversineKm(c, area) <= NEAR_AREA_KM;
  };
  const ok = hits.filter((h) => h.name && !NOT_A_BUSINESS.has(h.category ?? '') && sameName(company, h.name, where) && inTown(h));
  const hit = ok[0];
  if (!hit) return undefined;
  const at = coordsOf(hit);
  const employer = mapName(company);
  const ofNetwork = (h: NominatimHit) => mapName(h.name!) === mapName(hit.name!)
    || (employer.length >= 4 && ` ${mapName(h.name!)} `.includes(` ${employer} `) && ` ${mapName(hit.name!)} `.includes(` ${employer} `));
  const several = at !== null && ok.some((h) => {
    const c = coordsOf(h);
    return c !== null && ofNetwork(h) && haversineKm(at, c) > ONE_SITE_KM;
  });
  return { hit, several };
}

/**
 * Nominatim searches: "<company>, <town>" (only the hits in the town: pickInTown), then the name alone around the
 * job's town (a business listed with another town or none); throws when the service doesn't answer properly (not
 * cached then).
 */
async function lookup(company: string, where: string, area: Coords | null, priority: MapPriority): Promise<{ hit: NominatimHit; several: boolean } | undefined> {
  const ok = (h: NominatimHit) => h.name && !NOT_A_BUSINESS.has(h.category ?? '') && sameName(company, h.name, where);
  const found = pickInTown(company, where, area, await nominatim(`${company}, ${where}`, 10, undefined, priority, true));
  if (found) return found;
  // By name alone only near the job's area, and only when it is one place: a chain with several
  // shops would be a guess
  if (!area) return undefined;
  const near = (await nominatim(company, 10, viewboxAround(area, NEAR_AREA_KM), priority)).filter((h) => {
    const c = coordsOf(h);
    return ok(h) && c !== null && haversineKm(c, area) <= NEAR_AREA_KM;
  });
  const first = coordsOf(near[0]);
  if (!first || near.some((h) => haversineKm(first, coordsOf(h) ?? first) > ONE_SITE_KM)) return undefined;
  return { hit: near[0]!, several: false };
}

/** A branch is looked for within this distance (km) of the place a posting names */
const BRANCH_KM = 2.5;
/** Words naming a kind of business, not a company: a name made only of them says nothing about which shop it is */
const GENERIC = new Set([
  'bar', 'caffe', 'caffetteria', 'pizzeria', 'ristorante', 'trattoria', 'osteria', 'pub', 'bistrot', 'hotel', 'albergo',
  'farmacia', 'parafarmacia', 'supermercato', 'supermarket', 'market', 'minimarket', 'negozio', 'store', 'shop', 'outlet',
  'boutique', 'studio', 'centro', 'servizi', 'service', 'agenzia', 'impresa', 'azienda', 'cooperativa', 'coop', 'panificio',
  'forno', 'pasticceria', 'gelateria', 'macelleria', 'ottica', 'profumeria', 'tabaccheria', 'edicola', 'lavanderia',
  'officina', 'autofficina', 'palestra', 'scuola', 'clinica', 'residenza', 'casa', 'ristorazione', 'catering', 'pulizie',
  'costruzioni', 'edile', 'logistica', 'trasporti', 'magazzino', 'abbigliamento', 'calzature', 'arredamento', 'mobili',
  'ferramenta', 'elettronica',
]);

/** A name the map can tell a shop by: some word that isn't a kind of business, and not too short */
export function branchSearchable(company: string): boolean {
  const name = mapName(company);
  return name.length >= 4 && name.split(' ').some((t) => !GENERIC.has(t));
}

/**
 * Of the map's hits for a company around a place, its branch there: named like the company (the company's name
 * in the shop's, or the shop's in the company's), within BRANCH_KM; one whose address names the place first, then
 * the nearest
 */
export function pickBranch(company: string, place: PlacePoint, hits: NominatimHit[]): NominatimHit | undefined {
  const name = mapName(company);
  const named = (h: NominatimHit) => {
    const shop = mapName(h.name ?? '');
    return shop.length >= 4 && (` ${shop} `.includes(` ${name} `) || ` ${name} `.includes(` ${shop} `));
  };
  const near = hits
    .map((h) => ({ h, c: coordsOf(h) }))
    .filter((x): x is { h: NominatimHit; c: Coords } => x.c !== null && !NOT_A_BUSINESS.has(x.h.category ?? '') && named(x.h)
      && haversineKm(x.c, place) <= BRANCH_KM)
    .map((x) => ({ ...x, km: haversineKm(x.c, place), here: mentionsPlace(x.h.display_name, place.name) }))
    .sort((a, b) => Number(b.here) - Number(a.here) || a.km - b.km);
  return near[0]?.h;
}

/** "EuroSpin, Via Bonfadini, Santa Giulia, Milano": the first parts of the map's description */
const shortAddress = (hit: NominatimHit) => hit.display_name.split(',').slice(0, 5).join(',').trim();

/**
 * The employer's branch nearest the place a posting names (a district or village of the area), on the map: for a
 * chain, or a business the map doesn't know in the town as a whole. Cached under its own key, which the job
 * carries (branch_key). Never for staffing agencies, jobs published for an unnamed employer, remote work, or names
 * the map can't tell a shop by (branchSearchable). Null when none is known.
 */
export async function findBranch(job: JobRow, defaultTown: string, place: PlacePoint, osmLookups: boolean, priority: MapPriority = 'background'): Promise<{ address: string | null; coords: Coords } | null> {
  const { employer, publisher, remote, where } = employerKey(job, defaultTown);
  if (!employer || publisher || remote || isStaffingAgency(employer) || !branchSearchable(employer)) {
    setJobBranchKey(job.id, null);
    return null;
  }
  const key = `branch|${normalize(employer)}|${normalize(place.name)}|${normalize(where)}`;
  setJobBranchKey(job.id, key);
  let cached = getCompany(key);
  if (lookupDue(cached?.checked_at, cached?.lookup_v) && osmLookups && osmEnabled()) {
    try {
      const hit = pickBranch(employer, place, await nominatim(mapName(employer), 10, viewboxAround(place, BRANCH_KM), priority));
      saveCompany({
        key,
        found: hit ? 1 : 0,
        osm_name: hit?.name ?? null,
        osm_type: hit?.type ?? null,
        address: hit ? shortAddress(hit) : null,
        lat: coordsOf(hit)?.lat ?? null,
        lon: coordsOf(hit)?.lon ?? null,
      }, LOOKUP_VERSION);
      cached = getCompany(key);
    } catch (err) {
      log('[company]', err instanceof Error ? err.message : err);
    }
  }
  return cached?.found === 1 && cached.lat !== null && cached.lon !== null ? { address: cached.address, coords: { lat: cached.lat, lon: cached.lon } } : null;
}

/** A website that couldn't be read is not tried again for this long */
const SITE_RETRY_MS = CACHE_DAYS * 86_400_000;

/** Was this domain tried lately without success? */
export function siteTriedLately(info: CompanyInfo, domain: string, now = Date.now()): boolean {
  return info.siteTried?.domain === domain && now - Date.parse(info.siteTried.at) < SITE_RETRY_MS;
}

/** Lookups of an employer under way, by key (cleared when they are done) */
const underway = new Map<string, Promise<unknown>>();

/**
 * Runs `fn` once the lookups under way for this employer are done (the scorer, the workplace loop and a refresh
 * from Impostazioni may ask at the same moment): what it reads then holds what they found, so two lookups never
 * search Brave or sum up twice, nor save over each other.
 */
function inTurn<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const run = (underway.get(key) ?? Promise.resolve()).then(fn);
  const done = run.then(() => undefined, () => undefined);
  underway.set(key, done);
  void done.then(() => {
    if (underway.get(key) === done) underway.delete(key);
  });
  return run;
}

/**
 * What public pages say about the company: cached CACHE_DAYS, completed when a posting names its website. Only
 * what costs nothing (the website and Wikipedia): a Brave search and the AI's summary go to the postings that fit
 * (completeCompany). `refresh` false (someone is waiting for the answer): only what is cached.
 */
async function companyInfo(company: string, job: JobRow, key: string, refresh = true): Promise<CompanyInfo | null> {
  if (!refresh) return getCompanyInfo(key) ?? null;
  return inTurn(key, async () => {
    const cached = getCompanyInfo(key);
    const posting = `${job.description ?? ''}\n${job.url}`;
    try {
      if (!cached || Date.now() - Date.parse(cached.checkedAt) > CACHE_DAYS * 86_400_000) {
        const info = await freeLookup(company, posting, cached);
        saveCompanyInfo(key, info);
        return info;
      }
      const domain = cached.site ? undefined : companyDomain(company, posting);
      if (domain && !siteTriedLately(cached, domain)) {
        if (await addSite(cached, domain)) delete cached.siteTried;
        // A site that can't be read is remembered, not asked again for every posting that names it
        else cached.siteTried = { domain, at: new Date().toISOString() };
        saveCompanyInfo(key, cached);
      }
      if (cached.site && !cached.site.addresses) {
        await addSiteAddresses(cached);
        saveCompanyInfo(key, cached);
      }
    } catch (err) {
      log('[company] info:', err instanceof Error ? err.message : err);
    }
    return cached ?? null;
  });
}

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return undefined;
  }
};

/**
 * What says which company a lookup is about, beyond its name: its website's domain, when the domain carries the
 * employer's name (not a page it was sent on to), and its Wikipedia page
 */
function identity(employer: string, info: CompanyInfo): { domains: string[]; wiki?: string } {
  const hosts = [info.site && hostOf(info.site.url), info.siteTried?.domain];
  const domains = hosts.map((h) => (h ? companyDomain(employer, h) : undefined)).filter((d): d is string => !!d);
  return { domains: [...new Set(domains)], wiki: info.wiki?.title };
}

/**
 * The same company, searched on Brave lately for another town (a chain, a known company): the same website
 * domain or the same Wikipedia page, never the name alone ("Bar Roma" in two towns is two businesses). The one
 * with a summary first, then the latest.
 */
function searchedTwin(employer: string, key: string, info: CompanyInfo): CompanyInfo | undefined {
  const own = identity(employer, info);
  if (!own.domains.length && !own.wiki) return undefined;
  const summed = (i: CompanyInfo) => Number(!!i.summarized && !!i.about);
  return companyInfosLike(key, own)
    .filter((other) => {
      if (!other.braveAt || braveDue(other.braveAt)) return false;
      const theirs = identity(employer, other);
      return (!!own.wiki && theirs.wiki === own.wiki) || theirs.domains.some((d) => own.domains.includes(d));
    })
    .sort((a, b) => summed(b) - summed(a) || b.braveAt!.localeCompare(a.braveAt!))[0];
}

/**
 * For a posting that fits (scored from SCORE_OK, trust from TRUST_MIN), so the month's Brave searches go to the
 * employers worth applying to: a Brave search when its interval has passed and this week's share has one left
 * (unless the same company was searched for another town: that search and its summary are taken over), and the
 * AI's summary («chi è») when there is something new to sum up. Returns the check with what is known when it
 * changes what the AI is told about the employer (the posting is then judged again), else null.
 */
export async function completeCompany(job: JobRow, defaultTown: string, check: CompanyCheck | null): Promise<CompanyCheck | null> {
  if (!check?.name) return null;
  const { employer, where, key } = employerKey(job, defaultTown);
  if (!employer || !key) return null;
  return inTurn(key, async () => {
    // Read now: a lookup of this employer that was under way has left its search and summary here
    let info = getCompanyInfo(key);
    // Nothing cached: the free lookup failed just now, and is tried again with the next posting
    if (!info) return null;
    try {
      let brave = !!braveKey() && braveDue(info.braveAt);
      const twin = brave ? searchedTwin(employer, key, info) : undefined;
      if (twin) {
        // Searched for the other town: searched for this one, and its summary holds what Brave found
        info.braveAt = twin.braveAt;
        if (twin.summarized && twin.about) {
          info.about = twin.about;
          info.summarized = true;
        }
        brave = false;
        saveCompanyInfo(key, info);
      }
      brave &&= braveLeft() > 0;
      if (brave || hasHeldResults(key) || (!info.summarized && describeInfo(info).length)) {
        info = await completeInfo({ key, name: employer, town: where }, info, brave, aboutContext(job));
        saveCompanyInfo(key, info);
      }
    } catch (err) {
      log('[company] info:', err instanceof Error ? err.message : err);
    }
    const fuller = { ...check, info };
    return describeCheck(fuller) === describeCheck(check) ? null : fuller;
  });
}

/** What the posting says, for telling its employer from a namesake in the summary */
function aboutContext(job: JobRow): AboutContext {
  const facts = job.facts ? (JSON.parse(job.facts) as JobFacts) : null;
  return { title: job.title, employerAbout: facts?.employerAbout ?? null };
}

/** Who the employer is and where: the key its lookups are cached under */
function employerKey(job: JobRow, defaultTown: string) {
  const facts = job.facts ? (JSON.parse(job.facts) as JobFacts) : null;
  const { employer, publisher, employerAbout } = employerOf({ company: job.company, facts, title: job.title });
  const remote = REMOTE.test(normalize(job.location ?? '')) || REMOTE.test(normalize(job.title));
  const where = remote ? 'remoto' : town(job, defaultTown);
  return { employer, publisher, employerAbout, remote, where, key: employer ? `${normalize(employer)}|${normalize(where)}` : null };
}

/**
 * Look the employer of a job up again on request (website, Wikipedia, Brave Search, the AI's summary), saved
 * under `key` (the one its jobs carry): always a new Brave search, unless another lookup searched this employer
 * while this one waited for it. Returns the "chi è" before and after; null when the posting names no employer.
 * Throws when every source failed.
 */
export async function refreshCompanyInfo(job: JobRow, defaultTown: string, key: string): Promise<{ before?: string; after?: string } | null> {
  const { employer, where } = employerKey(job, defaultTown);
  if (!employer) return null;
  const asked = getCompanyInfo(key);
  return inTurn(key, async () => {
    const previous = getCompanyInfo(key);
    // Searched by the lookup this one waited for: that search is the answer (Brave isn't asked again)
    const force = previous?.braveAt === asked?.braveAt;
    const who: Employer = { key, name: employer, town: where };
    const info = await lookupCompanyInfo(who, `${job.description ?? ''}\n${job.url}`, previous, force, aboutContext(job));
    saveCompanyInfo(key, info);
    return { before: asked?.about, after: info.about };
  });
}

/**
 * What is known about the employer. The map is searched only with `osmLookups` (the background workplace
 * loop, for the jobs worth it, at Nominatim's slow pace; «Come arrivare» at `priority` 'user'); the scorer uses
 * what is already cached. Remote jobs have no workplace to find on the map. Who the employer is: its website and
 * Wikipedia, never a Brave search or the AI's summary (completeCompany, for a posting that fits); with 'user'
 * priority someone is waiting, so from the cache only.
 */
export async function checkCompany(job: JobRow, defaultTown: string, osmLookups = false, priority: MapPriority = 'background'): Promise<CompanyCheck | null> {
  const { employer, publisher, employerAbout, remote, where } = employerKey(job, defaultTown);
  if (!employer && !publisher) return null;
  if (!employer) {
    // Published for a business it doesn't name: nothing to look up, and the publisher's address isn't the workplace
    setJobCompanyKey(job.id, null);
    return {
      name: null, publisher, employerAbout, isAgency: true, osm: null, info: null, recentPostings: companyPostings(publisher!),
      hidesEmployers: hidesEmployers(publisher!),
    };
  }
  const key = `${normalize(employer)}|${normalize(where)}`;
  setJobCompanyKey(job.id, key);

  let cached = getCompany(key);
  if (lookupDue(cached?.checked_at, cached?.lookup_v) && osmLookups && !remote && osmEnabled()) {
    try {
      const area = job.location ? await placeCoords(job.location, undefined, priority) : null;
      const found = await lookup(employer, where, area, priority);
      // A chain: on the map (its name and kind say so), but no single address or position for the workplace
      const one = found && !found.several ? found.hit : undefined;
      saveCompany({
        key,
        found: found ? 1 : 0,
        osm_name: found?.hit.name ?? null,
        osm_type: found?.hit.type ?? null,
        address: one ? shortAddress(one) : null,
        lat: coordsOf(one)?.lat ?? null,
        lon: coordsOf(one)?.lon ?? null,
      }, LOOKUP_VERSION);
      cached = getCompany(key);
    } catch (err) {
      // Service down or refusing: not cached, retried next time; judged without it ("lookup
      // unavailable") unless an older answer is still in the cache
      log('[company]', err instanceof Error ? err.message : err);
    }
  }

  return {
    name: employer,
    publisher,
    employerAbout,
    isAgency: publisher !== null || isStaffingAgency(employer),
    info: await companyInfo(employer, job, key, priority === 'background'),
    osm: cached
      ? {
          found: cached.found === 1, name: cached.osm_name, type: cached.osm_type, address: cached.address,
          coords: cached.lat !== null && cached.lon !== null ? { lat: cached.lat, lon: cached.lon } : null,
        }
      : null,
    recentPostings: companyPostings(job.company ?? employer),
  };
}

/**
 * The evidence about the employer, for the scorer. Only what was found: a business missing from the map or the
 * web, or with no other postings, says nothing (most small ones are), and a line saying so ends up in the AI's
 * notes anyway. `anonymous`: the publisher not authorized to leave the employer unnamed (anonymousPublisher), told
 * apart from the others only by the reminder: the rules decide what it means (judge.ts).
 */
export function describeCheck(check: CompanyCheck | null, anonymous: string | null = null): string {
  if (!check) return 'Company name: not given in the posting.';
  const lines: string[] = [];
  if (check.name) {
    lines.push(`Employer: ${check.name}${check.isAgency && !check.publisher ? ' (staffing agency / job board: the real employer is a client)' : ''}`);
  } else {
    lines.push(`Employer: not named in the posting${check.employerAbout ? `; it describes it as "${check.employerAbout}"` : ''}.`);
  }
  if (check.publisher && anonymous) {
    // What the law says about it is the rules' business (judge.ts): told here, the model called it a warning sign
    lines.push(`Published by: ${check.publisher}, a recruiter or job site publishing for businesses it does not name `
      + '(many postings for different businesses are expected from it). The candidate is told the employer is not named '
      + 'and to ask for the name.');
  } else if (check.publisher) {
    lines.push(`Published by: ${check.publisher}, a recruiter, agency or job platform publishing for other businesses `
      + '(many postings for different businesses are expected from it).');
  }
  if (check.name && check.osm?.found) {
    lines.push(check.osm.address
      ? `OpenStreetMap: found "${check.osm.name}" (${check.osm.type}) at ${check.osm.address}.`
      : `OpenStreetMap: found "${check.osm.name}" (${check.osm.type}), with several branches in the town.`);
  }
  const info = check.info ? describeInfo(check.info) : [];
  if (info.length) lines.push(...info);
  // Brave's results are not kept (its terms), only the summary made from them
  else if (check.info?.about) lines.push(`Web search${check.info.braveAt ? ` on ${check.info.braveAt.slice(0, 10)}` : ''}: results found, summed up below.`);
  if (check.info?.about) lines.push(`Summary: ${check.info.about}`);
  const n = check.recentPostings.length;
  if (n > 1) {
    lines.push(`Postings by ${check.publisher ?? 'this company'} seen in the last 3 weeks: ${n}`);
    lines.push(...check.recentPostings.slice(0, 10).map((p) => `  - ${p.title}${p.location ? ` (${p.location})` : ''}`));
  }
  return lines.join('\n');
}

/** Free webmail: anyone can open an address there */
const WEBMAIL = /@(?:gmail|googlemail|hotmail|outlook|live|msn|libero|yahoo|ymail|virgilio|tiscali|alice|tim|icloud|me|aol|email|inwind|fastwebnet|katamail)\./i;

/** How the posting asks to be contacted, for the trust rating (only the domain of an address, never the address) */
export function contactLine(job: Pick<JobRow, 'description' | 'url'>, employer: string | null, excerpt: boolean): string {
  const text = job.description ?? '';
  const { emails, phones } = extractContacts(text);
  const domain = employer ? companyDomain(employer, `${text}\n${job.url}`) : undefined;
  const own = emails.filter((e) => !WEBMAIL.test(e));
  const at = (e: string) => e.split('@')[1] ?? '';
  if (domain && own.some((e) => at(e) === domain || at(e).endsWith(`.${domain}`))) {
    return `Contact in the posting: an email at the employer's own domain (${domain}).`;
  }
  if (own.length) return `Contact in the posting: an email at ${at(own[0]!)}.`;
  if (emails.length) return `Contact in the posting: only a free webmail address (${at(emails[0]!)}).`;
  if (/whats\s?app/i.test(text)) return 'Contact in the posting: WhatsApp.';
  if (phones.length) return 'Contact in the posting: only a phone number.';
  return excerpt ? 'Contact in the posting: not in the excerpt.' : 'Contact in the posting: none written (apply through the job site).';
}

/**
 * The posting doesn't name the employer and whoever published it is neither an authorized staffing agency nor
 * a public body: in Italy only those may publish for clients they don't name (d.lgs. 276/2003, art. 9 and 6).
 * Returns the publisher.
 */
export function anonymousPublisher(check: CompanyCheck | null, description: string | null): string | null {
  if (!check || check.name || !check.publisher) return null;
  return mayHideEmployer(check.publisher, description ?? '') ? null : check.publisher;
}
