import { config } from '../config.ts';
import type { RawJob, Source } from '../types.ts';
import { fetchJson, stripHtml, throttle } from './http.ts';

// Official API: https://developer.adzuna.com/docs/search
interface AdzunaResponse {
  results: {
    id: string;
    title: string;
    description?: string;
    redirect_url: string;
    created?: string;
    company?: { display_name?: string };
    location?: { display_name?: string; area?: string[] };
    salary_min?: number;
    salary_max?: number;
    contract_time?: string;
    contract_type?: string;
  }[];
}

const wait = throttle(1500);

export const adzuna: Source = {
  id: 'adzuna',
  label: 'Adzuna',
  enabled: () => Boolean(config.adzuna.appId && config.adzuna.appKey),
  pollMinutes: () => config.pollMinutes,

  async search(query, profile) {
    await wait();
    const params = new URLSearchParams({
      app_id: config.adzuna.appId ?? '',
      app_key: config.adzuna.appKey ?? '',
      what: query,
      where: profile.location.searchWhere,
      distance: String(profile.location.radiusKm),
      max_days_old: '3',
      results_per_page: '50',
      sort_by: 'date',
    });
    const data = await fetchJson<AdzunaResponse>(
      `https://api.adzuna.com/v1/api/jobs/it/search/1?${params}`,
      { headers: { Accept: 'application/json' } },
    );
    return data.results.map((r): RawJob => ({
      source: 'adzuna',
      sourceId: String(r.id),
      title: stripHtml(r.title) ?? r.title,
      company: r.company?.display_name,
      location: r.location?.area?.slice(1).reverse().join(', ') || r.location?.display_name,
      description: stripHtml(r.description),
      url: r.redirect_url,
      postedAt: r.created,
      salary: salary(r.salary_min, r.salary_max),
      contract: [r.contract_time, r.contract_type].filter(Boolean).join(', ') || undefined,
    }));
  },
};

function salary(min?: number, max?: number): string | undefined {
  if (!min && !max) return undefined;
  const f = (n: number) => `€${Math.round(n).toLocaleString('it-IT')}`;
  return min && max && min !== max ? `${f(min)} - ${f(max)}` : f((min ?? max)!);
}
