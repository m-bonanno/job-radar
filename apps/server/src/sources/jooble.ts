import { config } from '../config.ts';
import type { RawJob, Source } from '../types.ts';
import { joobleKey } from '../settings.ts';
import { fetchText, HttpError, stripHtml, throttle } from './http.ts';

// Official API: https://jooble.org/api/about
interface JoobleResponse {
  totalCount: number;
  jobs: {
    id: number | string;
    title: string;
    location?: string;
    snippet?: string;
    salary?: string;
    source?: string;
    type?: string;
    link: string;
    company?: string;
    updated?: string;
  }[];
}

// Jooble only accepts these radius values (km)
const RADII = [0, 4, 8, 16, 26, 40, 80];
// Jooble answers 429 to quick bursts: a few seconds between searches, and one retry after a pause
const wait = throttle(3000, 1000);
const RETRY_AFTER_MS = 30_000;

export const jooble: Source = {
  id: 'jooble',
  label: 'Jooble',
  enabled: () => Boolean(joobleKey()),
  pollMinutes: () => config.pollMinutes,

  async search(query, profile) {
    await wait();
    const radius = RADII.find((r) => r >= profile.location.radiusKm) ?? 80;
    const since = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
    const post = () => fetchText(`https://${config.jooble.host}/api/${joobleKey()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        keywords: query,
        location: profile.location.searchWhere,
        radius: String(radius),
        page: '1',
        ResultOnPage: '50',
        datecreatedfrom: since,
      }),
    });
    let raw: string;
    try {
      raw = await post();
    } catch (err) {
      if (!(err instanceof HttpError && err.status === 429)) throw err;
      await new Promise((r) => setTimeout(r, RETRY_AFTER_MS));
      raw = await post();
    }
    // Jooble ids are 64-bit integers: JSON.parse would round them and different jobs could
    // collide, so read them as strings
    const data = JSON.parse(raw.replace(/"id"\s*:\s*(-?\d+)/g, '"id":"$1"')) as JoobleResponse;
    return data.jobs.map((r): RawJob => ({
      source: 'jooble',
      sourceId: String(r.id),
      title: stripHtml(r.title) ?? r.title,
      company: r.company || undefined,
      location: r.location || undefined,
      description: stripHtml(r.snippet),
      url: r.link,
      postedAt: r.updated,
      salary: r.salary || undefined,
      contract: r.type || undefined,
    }));
  },
};
