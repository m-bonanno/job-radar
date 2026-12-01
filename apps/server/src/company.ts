import { isStaffingAgency } from '../../../shared/rules.ts';
import { companyPostings, getCompany, normalize, saveCompany, setJobCompanyKey, type JobRow } from './db.ts';
import { coordsOf, haversineKm, nominatim, placeCoords, viewboxAround, type Coords, type NominatimHit } from './geo.ts';
import { log } from './log.ts';

// Company background check from open data, used to spot vague or fake postings:
// - OpenStreetMap (Nominatim): is there a business with this name in the town?
//   Policy: max 1 request/second, identifying User-Agent, results cached (see geo.ts).
// - Our own database: how many different postings this company published recently.

const CACHE_DAYS = 30;


export interface CompanyCheck {
  name: string;
  isAgency: boolean;
  osm: { found: boolean; name?: string | null; type?: string | null; address?: string | null; coords?: Coords | null } | null;
  recentPostings: { title: string; location: string | null }[];
}

function town(job: JobRow, fallback: string): string {
  return (job.location ?? fallback).split(/[,(]/)[0]!.trim() || fallback;
}

// Legal forms and filler words that say nothing about which company it is
const NOISE = new Set(['srl', 'srls', 'spa', 'snc', 'sas', 'sapa', 'scarl', 'scrl', 'soc', 'societa', 'di', 'del', 'della', 'e', 'the', 'group', 'gruppo', 'italia', 'italy']);
/**
 * Is this map entry named like the company? Legal forms, filler words and the town name
 * ("Canoa Club Perugia" is not "Università di Perugia") are ignored; short names don't count.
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

// Streets, towns and areas share names with companies ("Via Rossi", "Corciano"): not a business
const NOT_A_BUSINESS = new Set(['highway', 'boundary', 'place', 'landuse', 'natural', 'waterway', 'railway']);

/** Lookups made with an older method are done again when they found nothing (v2 could pick a far-away branch: redone) */
const LOOKUP_VERSION = 3;
/** A business found by name alone must be this close to the job's town or district centre (km) */
const NEAR_AREA_KM = 6;

/**
 * Nominatim searches: "<company>, <town>", then the name alone around the job's town (a business
 * listed with another town or none); throws when the service doesn't answer properly (not cached then)
 */
async function lookup(company: string, where: string, area: Coords | null): Promise<NominatimHit | undefined> {
  const ok = (h: NominatimHit) => h.name && !NOT_A_BUSINESS.has(h.category ?? '') && sameName(company, h.name, where);
  const hit = (await nominatim(`${company}, ${where}`)).find(ok);
  if (hit) return hit;
  // By name alone only near the job's area, and only when it is one place: a chain with several
  // shops would be a guess
  if (!area) return undefined;
  const near = (await nominatim(company, 10, viewboxAround(area, NEAR_AREA_KM))).filter((h) => {
    const c = coordsOf(h);
    return ok(h) && c !== null && haversineKm(c, area) <= NEAR_AREA_KM;
  });
  const first = coordsOf(near[0]);
  if (!first || near.some((h) => haversineKm(first, coordsOf(h) ?? first) > 1)) return undefined;
  return near[0];
}

export async function checkCompany(job: JobRow, defaultTown: string): Promise<CompanyCheck | null> {
  if (!job.company) return null;
  const where = town(job, defaultTown);
  const key = `${normalize(job.company)}|${normalize(where)}`;
  setJobCompanyKey(job.id, key);

  let cached = getCompany(key);
  // (found before positions were stored: looked up again for its coordinates)
  const stale = !cached || Date.now() - Date.parse(cached.checked_at) > CACHE_DAYS * 86_400_000
    || (cached.found === 1 && cached.lat === null) || (cached.found === 0 && cached.lookup_v < LOOKUP_VERSION)
    || cached.lookup_v === 2;
  if (stale) {
    try {
      const area = job.location ? await placeCoords(job.location) : null;
      const hit = await lookup(job.company, where, area);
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
    name: job.company,
    isAgency: isStaffingAgency(job.company),
    osm: cached
      ? {
          found: cached.found === 1, name: cached.osm_name, type: cached.osm_type, address: cached.address,
          coords: cached.lat !== null && cached.lon !== null ? { lat: cached.lat, lon: cached.lon } : null,
        }
      : null,
    recentPostings: companyPostings(job.company),
  };
}

export function describeCheck(check: CompanyCheck | null): string {
  if (!check) return 'Company name: not given in the posting.';
  const lines = [`Company name: ${check.name}${check.isAgency ? ' (staffing agency / job board: the real employer is a client)' : ''}`];
  if (!check.osm) lines.push('OpenStreetMap: lookup unavailable.');
  else if (check.osm.found) lines.push(`OpenStreetMap: found "${check.osm.name}" (${check.osm.type}) at ${check.osm.address}.`);
  else lines.push('OpenStreetMap: no business with this name in this town (weak signal: small offices are often missing).');
  const n = check.recentPostings.length;
  lines.push(`Postings by this company seen in the last 3 weeks: ${n}`);
  if (n > 1) lines.push(...check.recentPostings.slice(0, 10).map((p) => `  - ${p.title}${p.location ? ` (${p.location})` : ''}`));
  return lines.join('\n');
}
