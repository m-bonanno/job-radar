import { companyPostings, getCompany, normalize, saveCompany, setJobCompanyKey, type JobRow } from './db.ts';
import { VERSION } from './config.ts';
import { throttle } from './sources/http.ts';
import { log } from './log.ts';

// Company background check from open data, used to spot vague or fake postings:
// - OpenStreetMap (Nominatim): is there a business with this name in the town?
//   Policy: max 1 request/second, identifying User-Agent, results cached.
// - Our own database: how many different postings this company published recently.

const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const CACHE_DAYS = 30;
const wait = throttle(1100);
const USER_AGENT = `job-radar/${VERSION} (+https://github.com/m-bonanno/job-radar)`;

// Staffing agencies and aggregators: real companies, but the employer is someone else
const AGENCIES = /\b(adecco|randstad|gi group|manpower|umana|openjobmetis|synergie|etjca|temporary|orienta|lavoropiu|during|e work|ework|start people|staff spa|maw|tempor|impiegando|jobtech|kelly)\b/;

export interface CompanyCheck {
  name: string;
  isAgency: boolean;
  osm: { found: boolean; name?: string | null; type?: string | null; address?: string | null } | null;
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

interface NominatimHit {
  name?: string;
  category?: string;
  type?: string;
  display_name: string;
}

// Streets, towns and areas share names with companies ("Via Rossi", "Corciano"): not a business
const NOT_A_BUSINESS = new Set(['highway', 'boundary', 'place', 'landuse', 'natural', 'waterway', 'railway']);

/** One Nominatim search; throws when the service doesn't answer properly (not cached then) */
async function lookup(company: string, where: string): Promise<NominatimHit | undefined> {
  await wait();
  const params = new URLSearchParams({ format: 'jsonv2', limit: '5', countrycodes: 'it', q: `${company}, ${where}` });
  const res = await fetch(`${NOMINATIM}?${params}`, {
    headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'it' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Nominatim HTTP ${res.status}`);
  const hits = (await res.json()) as NominatimHit[];
  if (!Array.isArray(hits)) throw new Error('Nominatim: unexpected answer');
  return hits.find((h) => h.name && !NOT_A_BUSINESS.has(h.category ?? '') && sameName(company, h.name, where));
}

export async function checkCompany(job: JobRow, defaultTown: string): Promise<CompanyCheck | null> {
  if (!job.company) return null;
  const where = town(job, defaultTown);
  const key = `${normalize(job.company)}|${normalize(where)}`;
  setJobCompanyKey(job.id, key);

  let cached = getCompany(key);
  const stale = !cached || Date.now() - Date.parse(cached.checked_at) > CACHE_DAYS * 86_400_000;
  if (stale) {
    try {
      const hit = await lookup(job.company, where);
      saveCompany({
        key,
        found: hit ? 1 : 0,
        osm_name: hit?.name ?? null,
        osm_type: hit?.type ?? null,
        address: hit ? hit.display_name.split(',').slice(0, 5).join(',').trim() : null,
      });
      cached = getCompany(key);
    } catch (err) {
      // Service down or refusing: not cached, retried next time; judged without it ("lookup
      // unavailable") unless an older answer is still in the cache
      log('[company]', err instanceof Error ? err.message : err);
    }
  }

  return {
    name: job.company,
    isAgency: AGENCIES.test(normalize(job.company)),
    osm: cached ? { found: cached.found === 1, name: cached.osm_name, type: cached.osm_type, address: cached.address } : null,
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
