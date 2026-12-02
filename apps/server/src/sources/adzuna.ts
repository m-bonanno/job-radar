import { config } from '../config.ts';
import { getSetting, setSetting } from '../db.ts';
import { listProfiles } from '../profiles.ts';
import { adzunaEveryHours, adzunaKeys } from '../settings.ts';
import { localDay } from '../time.ts';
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

interface AdzunaResponse {
  count: number;
  results: AdzunaJob[];
}

// Free limits: 25 calls a minute, 250 a day, 2500 a month. The monthly one is the tightest (about 80 a
// day): the polling interval stretches with the number of searches to stay within it, and a day's
// calls are counted in the database (they survive restarts).
const DAILY_BUDGET = 80;
const wait = throttle(3000);
const countKey = () => `adzuna:calls:${localDay(new Date())}`;
const callsToday = () => Number(getSetting(countKey()) ?? 0);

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

/** The shortest interval that keeps all the searches within the daily budget */
export function adzunaMinMinutes(): number {
  const queries = listProfiles().reduce((n, p) => n + p.tracks.reduce((m, t) => m + t.queries.length, 0), 0);
  return Math.max(config.pollMinutes, Math.ceil((queries * 24 * 60) / DAILY_BUDGET));
}

export const adzuna: Source = {
  id: 'adzuna',
  label: 'Adzuna',
  enabled: () => Boolean(adzunaKeys().appId && adzunaKeys().appKey),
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
      results_per_page: '50',
      'content-type': 'application/json',
    });
    const data = await fetchJson<AdzunaResponse>(`https://api.adzuna.com/v1/api/jobs/it/search/1?${params}`, {
      headers: { Accept: 'application/json' },
    });
    return (data.results ?? []).map(mapAdzunaJob);
  },
};
