import { config, VERSION } from '../config.ts';
import { freehireEnabled } from '../settings.ts';
import type { RawJob, Source } from '../types.ts';
import { asRemote, freehireCities, freehireRemoteGeo, freehireToRaw, type FreehireJob } from './freehire-map.ts';
import { fetchText, HttpError, throttle } from './http.ts';

// freehire.me public API (https://freehire.me/openapi.yaml): no key, 300 requests a minute per IP.
// Its terms allow keyless use "for personal and non-commercial use — a tool you run for yourself",
// which is what a Job Radar install is. It aggregates company career pages (Teamtailor, Workday,
// inRecruiting…) and also LinkedIn: those are excluded here, LinkedIn being an opt-in source of its own.

// The agent search: same filters as /jobs/search, but each posting has its whole description instead of
// the ~1000-character preview, so the AI reads the full text and no posting page needs to be opened
const SEARCH = 'https://freehire.me/api/v1/agent/jobs/search';
// One posting by its slug: it answers for closed postings too, with closed_at set (search leaves them out)
const ONE = 'https://freehire.me/api/v1/jobs/';
const USER_AGENT = `job-radar/${VERSION} (+https://github.com/m-bonanno/job-radar)`;
/** Postings first seen by freehire in the last days (polled hourly: a week covers restarts and pauses) */
const OPEN_WITHIN_DAYS = 7;
const wait = throttle(1500, 500);

export const freehire: Source = {
  id: 'freehire',
  enabled: freehireEnabled,
  pollMinutes: () => config.pollMinutes,

  async search(query, profile) {
    await wait();
    const params = baseParams(query);
    for (const city of freehireCities(profile)) params.append('cities', city);
    return run(params);
  },

  async searchRemote(query, profile) {
    await wait();
    const params = baseParams(query);
    params.set('work_mode', 'remote');
    for (const [k, v] of freehireRemoteGeo(profile.location.remoteArea)) params.append(k, v);
    return (await run(params)).map(asRemote);
  },
};

function baseParams(query: string): URLSearchParams {
  return new URLSearchParams({
    q: query,
    source_exclude: 'linkedin',
    open_within_days: String(OPEN_WITHIN_DAYS),
    sort: 'posted_at',
    limit: '100',
    description_format: 'text',
  });
}

/**
 * One posting as freehire has it now (expiry.ts asks whether it is still open), undefined when freehire no longer
 * shows it (404). Spaced like the searches; a 429 or any other failure throws.
 */
export async function freehireJob(slug: string): Promise<FreehireJob | undefined> {
  await wait();
  try {
    const raw = await fetchText(`${ONE}${encodeURIComponent(slug)}`, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
    return (JSON.parse(raw) as { data?: FreehireJob }).data;
  } catch (err) {
    if (err instanceof HttpError && err.status === 404) return undefined;
    throw err;
  }
}

async function run(params: URLSearchParams): Promise<RawJob[]> {
  const get = () => fetchText(`${SEARCH}?${params}`, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
  let raw: string;
  try {
    raw = await get();
  } catch (err) {
    if (!(err instanceof HttpError && err.status === 429)) throw err;
    await new Promise((r) => setTimeout(r, 30_000));
    raw = await get();
  }
  const data = JSON.parse(raw) as { data?: FreehireJob[] };
  return (data.data ?? []).map(freehireToRaw).filter((j): j is RawJob => j !== undefined);
}
