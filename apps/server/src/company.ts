import { companyPostings, getCompany, normalize, saveCompany, setJobCompanyKey, type JobRow } from './db.ts';
import { throttle } from './sources/http.ts';

// Company background check from open data, used to spot vague or fake postings:
// - OpenStreetMap (Nominatim): is there a business with this name in the town?
//   Policy: max 1 request/second, identifying User-Agent, results cached.
// - Our own database: how many different postings this company published recently.

const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const CACHE_DAYS = 30;
const wait = throttle(1100);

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

export async function checkCompany(job: JobRow, defaultTown: string): Promise<CompanyCheck | null> {
  if (!job.company) return null;
  const where = town(job, defaultTown);
  const key = `${normalize(job.company)}|${normalize(where)}`;
  setJobCompanyKey(job.id, key);

  let cached = getCompany(key);
  const stale = !cached || Date.now() - Date.parse(cached.checked_at) > CACHE_DAYS * 86_400_000;
  if (stale) {
    try {
      await wait();
      const params = new URLSearchParams({ format: 'jsonv2', limit: '3', countrycodes: 'it', q: `${job.company}, ${where}` });
      const res = await fetch(`${NOMINATIM}?${params}`, {
        headers: { 'User-Agent': 'job-radar/0.1 (personal job alert tool)', 'Accept-Language': 'it' },
        signal: AbortSignal.timeout(15_000),
      });
      const hits = res.ok ? ((await res.json()) as { name?: string; type?: string; display_name: string }[]) : [];
      // Only count hits that are actually named like the company (not a street or a town)
      const name = normalize(job.company);
      const hit = hits.find((h) => h.name && (normalize(h.name).includes(name) || name.includes(normalize(h.name))));
      saveCompany({
        key,
        found: hit ? 1 : 0,
        osm_name: hit?.name ?? null,
        osm_type: hit?.type ?? null,
        address: hit ? hit.display_name.split(',').slice(0, 5).join(',').trim() : null,
      });
      cached = getCompany(key);
    } catch {
      // Lookup failed: judge without it, retry next time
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
