import { config } from '../config.ts';
import { counterKey, getSetting, savedToCheck, setSetting, type PostingToCheck } from '../db.ts';
import { getProfile, listProfiles } from '../profiles.ts';
import { adzunaEnabled, adzunaEveryHours, adzunaKeys } from '../settings.ts';
import { normalize } from '../text.ts';
import type { RawJob, Source } from '../types.ts';
import { fetchJson, SourcePausedError, stripHtml, throttle } from './http.ts';

// Official API: https://developer.adzuna.com/ (free keys for personal job search). Its terms ask for a
// visible link to Adzuna wherever its postings are shown: see SOURCES in shared/sources.ts.
export interface AdzunaJob {
  id: string | number;
  title: string;
  description?: string;
  redirect_url: string;
  created?: string;
  company?: { display_name?: string };
  location?: { display_name?: string; area?: string[] };
  salary_min?: number;
  salary_max?: number;
  /** "1" when Adzuna estimated the salary instead of reading it from the posting */
  salary_is_predicted?: string | number;
  contract_type?: string;
  contract_time?: string;
}

export interface AdzunaResponse {
  count: number;
  results: AdzunaJob[];
}

// Free limits: 25 calls a minute, 250 a day, 2500 a month. The monthly one is the tightest (about 80 a
// day): the polling interval stretches with the number of searches to stay within it, and a day's
// calls are counted in the database (they survive restarts).
const DAILY_BUDGET = 80;
/**
 * Of those, at most this many a day ask whether a saved posting is still listed (#240): the searches keep the rest,
 * and keep it all when nothing is saved
 */
export const ADZUNA_CHECKS_PER_DAY = 10;
/** Results asked for in one call: a search, or a check by the exact title */
const PER_PAGE = 50;
const wait = throttle(3000);
const countKey = () => counterKey('adzunaDay');
const callsToday = () => Number(getSetting(countKey()) ?? 0);
const checksKey = () => counterKey('adzunaChecksDay');
const checksToday = () => Number(getSetting(checksKey()) ?? 0);
/** Calls a day kept for the checks: one per saved posting, up to ADZUNA_CHECKS_PER_DAY */
const checksKept = () => Math.min(ADZUNA_CHECKS_PER_DAY, savedToCheck('adzuna'));
/** Checks still allowed today: within both the checks' share and the whole daily budget */
export const adzunaChecksLeft = () => Math.max(0, Math.min(ADZUNA_CHECKS_PER_DAY - checksToday(), DAILY_BUDGET - callsToday()));

/** Calls made today and the daily maximum */
export const adzunaUsage = () => ({ used: callsToday(), max: DAILY_BUDGET });

/** Tomorrow at midnight (local time): when the daily budget starts again */
function tomorrow(): number {
  const d = new Date();
  d.setHours(24, 0, 0, 0);
  return d.getTime();
}

const euro = (n: number) => Math.round(n).toLocaleString('it-IT');

/** "26.000 - 32.000 €/anno"; nothing when Adzuna only estimated it */
function salaryText(j: AdzunaJob): string | undefined {
  if (String(j.salary_is_predicted ?? '0') === '1') return undefined;
  const min = j.salary_min || j.salary_max;
  const max = j.salary_max || j.salary_min;
  if (!min || !max) return undefined;
  return `${min === max ? euro(min) : `${euro(min)} - ${euro(max)}`} €/anno`;
}

const CONTRACT_TYPE: Record<string, string> = { permanent: 'Tempo indeterminato', contract: 'Tempo determinato' };
const CONTRACT_TIME: Record<string, string> = { full_time: 'Full time', part_time: 'Part time' };

export function mapAdzunaJob(j: AdzunaJob): RawJob {
  const contract = [CONTRACT_TYPE[j.contract_type ?? ''], CONTRACT_TIME[j.contract_time ?? '']].filter(Boolean).join(', ');
  return {
    source: 'adzuna',
    sourceId: String(j.id),
    title: stripHtml(j.title) ?? j.title,
    company: j.company?.display_name || undefined,
    location: j.location?.display_name || undefined,
    description: stripHtml(j.description),
    url: j.redirect_url,
    postedAt: j.created,
    salary: salaryText(j),
    contract: contract || undefined,
  };
}

/**
 * The shortest interval that keeps all the searches within the daily budget, less the calls kept for the checks: a day at
 * most, as each run goes on from where the limit stopped the last one (pipeline.ts)
 */
export function adzunaMinMinutes(): number {
  const queries = listProfiles().reduce((n, p) => n + p.tracks.reduce((m, t) => m + t.queries.length, 0), 0);
  return Math.max(config.pollMinutes, Math.min(24 * 60, Math.ceil((queries * 24 * 60) / (DAILY_BUDGET - checksKept()))));
}

/** Whether Adzuna still lists a posting: 'unknown' when its answer concludes nothing */
export type ListedAnswer = 'listed' | 'missing' | 'unknown';

/**
 * What one search by a posting's exact title says about it (#240): listed when it comes back (its id, or the same
 * title and company under a new id, as a repost); missing when the whole list of results is in hand (fewer than a
 * page) and it isn't there; else unknown (a full page: a search that didn't narrow, or the posting beyond it).
 */
export function listedIn(c: Pick<PostingToCheck, 'sourceId' | 'title' | 'company'>, data: AdzunaResponse): ListedAnswer {
  const results = data.results ?? [];
  const same = (r: AdzunaJob) => String(r.id) === c.sourceId
    || (normalize(stripHtml(r.title) ?? r.title) === normalize(c.title) && Boolean(c.company)
      && normalize(r.company?.display_name ?? '') === normalize(c.company ?? ''));
  if (results.some(same)) return 'listed';
  return results.length < PER_PAGE && (data.count ?? results.length) <= results.length ? 'missing' : 'unknown';
}

/**
 * Asks Adzuna whether it still lists one of its saved postings (#240): a search by the exact title (`what_phrase`),
 * where the profile searches, through the official API (its link is never opened: it counts clicks). Counts in the
 * daily budget and in the checks' share.
 */
export async function adzunaListed(c: PostingToCheck): Promise<ListedAnswer> {
  const profile = getProfile(c.profileId);
  if (!profile) return 'unknown';
  if (adzunaChecksLeft() <= 0) throw new SourcePausedError(tomorrow(), 'daily limit');
  await wait();
  setSetting(countKey(), String(callsToday() + 1));
  setSetting(checksKey(), String(checksToday() + 1));
  const { appId, appKey } = adzunaKeys();
  const params = new URLSearchParams({
    app_id: appId!,
    app_key: appKey!,
    what_phrase: c.title,
    where: profile.location.searchWhere,
    distance: String(Math.max(1, Math.round(profile.location.radiusKm))),
    sort_by: 'date',
    results_per_page: String(PER_PAGE),
    'content-type': 'application/json',
  });
  const data = await fetchJson<AdzunaResponse>(`https://api.adzuna.com/v1/api/jobs/it/search/1?${params}`, {
    headers: { Accept: 'application/json' },
  });
  return listedIn(c, data);
}

export const adzuna: Source = {
  id: 'adzuna',
  hasKey: () => Boolean(adzunaKeys().appId && adzunaKeys().appKey),
  enabled: () => Boolean(adzunaKeys().appId && adzunaKeys().appKey) && adzunaEnabled(),
  // As often as the free limit allows, or less often if chosen in Impostazioni
  pollMinutes: () => Math.max(adzunaMinMinutes(), (adzunaEveryHours() ?? 0) * 60),
  pausedUntil: () => (callsToday() >= DAILY_BUDGET ? tomorrow() : 0),
  pauseNote: 'Finite le ricerche gratuite di oggi: riprendo domani.',

  async search(query, profile) {
    if (callsToday() >= DAILY_BUDGET) throw new SourcePausedError(tomorrow(), 'daily limit');
    await wait();
    setSetting(countKey(), String(callsToday() + 1));
    const { appId, appKey } = adzunaKeys();
    const params = new URLSearchParams({
      app_id: appId!,
      app_key: appKey!,
      what: query,
      where: profile.location.searchWhere,
      distance: String(Math.max(1, Math.round(profile.location.radiusKm))),
      max_days_old: '3',
      sort_by: 'date',
      results_per_page: String(PER_PAGE),
      'content-type': 'application/json',
    });
    const data = await fetchJson<AdzunaResponse>(`https://api.adzuna.com/v1/api/jobs/it/search/1?${params}`, {
      headers: { Accept: 'application/json' },
    });
    return (data.results ?? []).map(mapAdzunaJob);
  },
};
