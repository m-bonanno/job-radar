import { employerOf, isStaffingAgency, mayHideEmployer } from '../../../shared/rules.ts';
import { extractContacts } from '../../../shared/contacts.ts';
import type { CompanyInfo, JobFacts } from '../../../shared/types.ts';
import {
  addSite, braveLeft, companyDomain, completeInfo, describeInfo, freeLookup, lookupCompanyInfo, type AboutContext,
} from './about.ts';
import { braveDue, braveKey } from './settings.ts';
import {
  companyPostings, getCompany, getCompanyInfo, normalize, saveCompany, saveCompanyInfo, setJobCompanyKey, type JobRow,
} from './db.ts';
import {
  coordsOf, haversineKm, nominatim, osmEnabled, placeCoords, viewboxAround, type Coords, type MapPriority, type NominatimHit,
} from './geo.ts';
import { REMOTE } from './filters.ts';
import { log } from './log.ts';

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

/** Lookups made with an older method are done again when they found nothing (v2 could pick a far-away branch: redone) */
const LOOKUP_VERSION = 3;
/** A business found by name alone must be this close to the job's town or district centre (km) */
const NEAR_AREA_KM = 6;

/**
 * Nominatim searches: "<company>, <town>", then the name alone around the job's town (a business
 * listed with another town or none); throws when the service doesn't answer properly (not cached then)
 */
async function lookup(company: string, where: string, area: Coords | null, priority: MapPriority): Promise<NominatimHit | undefined> {
  const ok = (h: NominatimHit) => h.name && !NOT_A_BUSINESS.has(h.category ?? '') && sameName(company, h.name, where);
  const hit = (await nominatim(`${company}, ${where}`, 5, undefined, priority)).find(ok);
  if (hit) return hit;
  // By name alone only near the job's area, and only when it is one place: a chain with several
  // shops would be a guess
  if (!area) return undefined;
  const near = (await nominatim(company, 10, viewboxAround(area, NEAR_AREA_KM), priority)).filter((h) => {
    const c = coordsOf(h);
    return ok(h) && c !== null && haversineKm(c, area) <= NEAR_AREA_KM;
  });
  const first = coordsOf(near[0]);
  if (!first || near.some((h) => haversineKm(first, coordsOf(h) ?? first) > 1)) return undefined;
  return near[0];
}

/** A website that couldn't be read is not tried again for this long */
const SITE_RETRY_MS = CACHE_DAYS * 86_400_000;

/** Was this domain tried lately without success? */
export function siteTriedLately(info: CompanyInfo, domain: string, now = Date.now()): boolean {
  return info.siteTried?.domain === domain && now - Date.parse(info.siteTried.at) < SITE_RETRY_MS;
}

/**
 * What public pages say about the company: cached CACHE_DAYS, completed when a posting names its website. Only
 * what costs nothing (the website and Wikipedia): a Brave search and the AI's summary go to the postings that fit
 * (completeCompany). `refresh` false (someone is waiting for the answer): only what is cached.
 */
async function companyInfo(company: string, job: JobRow, key: string, refresh = true): Promise<CompanyInfo | null> {
  const cached = getCompanyInfo(key);
  if (!refresh) return cached ?? null;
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
  } catch (err) {
    log('[company] info:', err instanceof Error ? err.message : err);
  }
  return cached ?? null;
}

/**
 * For a posting that fits (scored from SCORE_OK, trust from TRUST_MIN), so the month's Brave searches go to the
 * employers worth applying to: a Brave search when its interval has passed and this week's share has one left,
 * and the AI's summary («chi è») when there is something new to sum up. Returns the check with what was found
 * when it changes what the AI is told about the employer (the posting is then judged again), else null.
 */
export async function completeCompany(job: JobRow, defaultTown: string, check: CompanyCheck | null): Promise<CompanyCheck | null> {
  if (!check?.name) return null;
  const { employer, where, key } = employerKey(job, defaultTown);
  // Nothing cached: the free lookup failed just now, and is tried again with the next posting
  const cached = key ? getCompanyInfo(key) : undefined;
  if (!employer || !key || !cached) return null;
  const brave = !!braveKey() && braveLeft() > 0 && braveDue(cached.braveAt);
  if (!brave && (cached.summarized || !describeInfo(cached).length)) return null;
  try {
    const info = await completeInfo(employer, where, cached, brave, aboutContext(job));
    saveCompanyInfo(key, info);
    const fuller = { ...check, info };
    return describeCheck(fuller) === describeCheck(check) ? null : fuller;
  } catch (err) {
    log('[company] info:', err instanceof Error ? err.message : err);
    return null;
  }
}

/** What the posting says, for telling its employer from a namesake in the summary */
function aboutContext(job: JobRow): AboutContext {
  const facts = job.facts ? (JSON.parse(job.facts) as JobFacts) : null;
  return { title: job.title, employerAbout: facts?.employerAbout ?? null };
}

/** Who the employer is and where: the key its lookups are cached under */
function employerKey(job: JobRow, defaultTown: string) {
  const facts = job.facts ? (JSON.parse(job.facts) as JobFacts) : null;
  const { employer, publisher, employerAbout } = employerOf({ company: job.company, facts });
  const remote = REMOTE.test(normalize(job.location ?? '')) || REMOTE.test(normalize(job.title));
  const where = remote ? 'remoto' : town(job, defaultTown);
  return { employer, publisher, employerAbout, remote, where, key: employer ? `${normalize(employer)}|${normalize(where)}` : null };
}

/**
 * Look the employer of a job up again on request (website, Wikipedia, Brave Search, the AI's summary), saved
 * under `key` (the one its jobs carry). Returns the "chi è" before and after; null when the posting names no
 * employer. Throws when every source failed.
 */
export async function refreshCompanyInfo(job: JobRow, defaultTown: string, key: string): Promise<{ before?: string; after?: string } | null> {
  const { employer, where } = employerKey(job, defaultTown);
  if (!employer) return null;
  const previous = getCompanyInfo(key);
  const info = await lookupCompanyInfo(employer, where, `${job.description ?? ''}\n${job.url}`, previous, true, aboutContext(job));
  saveCompanyInfo(key, info);
  return { before: previous?.about, after: info.about };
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
    };
  }
  const key = `${normalize(employer)}|${normalize(where)}`;
  setJobCompanyKey(job.id, key);

  let cached = getCompany(key);
  // (found before positions were stored: looked up again for its coordinates)
  const stale = !cached || Date.now() - Date.parse(cached.checked_at) > CACHE_DAYS * 86_400_000
    || (cached.found === 1 && cached.lat === null) || (cached.found === 0 && cached.lookup_v < LOOKUP_VERSION)
    || cached.lookup_v === 2;
  if (stale && osmLookups && !remote && osmEnabled()) {
    try {
      const area = job.location ? await placeCoords(job.location, undefined, priority) : null;
      const hit = await lookup(employer, where, area, priority);
      saveCompany({
        key,
        found: hit ? 1 : 0,
        osm_name: hit?.name ?? null,
        osm_type: hit?.type ?? null,
        address: hit ? hit.display_name.split(',').slice(0, 5).join(',').trim() : null,
        lat: coordsOf(hit)?.lat ?? null,
        lon: coordsOf(hit)?.lon ?? null,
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
  if (check.name && check.osm?.found) lines.push(`OpenStreetMap: found "${check.osm.name}" (${check.osm.type}) at ${check.osm.address}.`);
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
