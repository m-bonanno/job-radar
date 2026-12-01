import * as cheerio from 'cheerio';
import { config } from '../config.ts';
import type { RawJob, Source } from '../types.ts';
import { BROWSER_UA, fetchText, HttpError, throttle } from './http.ts';

// Public (logged-out) job search pages. No login, no bot-check bypass: if LinkedIn
// answers 429 we stop and wait COOLDOWN_MS before trying again.
const SEARCH = 'https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search';
const POSTING = 'https://www.linkedin.com/jobs-guest/jobs/api/jobPosting';
const COOLDOWN_MS = 30 * 60_000;

const headers = { 'User-Agent': BROWSER_UA, 'Accept-Language': 'it-IT,it;q=0.9,en;q=0.8' };
const wait = throttle(5000, 4000);
let coolingUntil = 0;

async function get(url: string): Promise<string> {
  if (Date.now() < coolingUntil) {
    throw new Error(`rate limited, paused until ${new Date(coolingUntil).toLocaleTimeString('it-IT')}`);
  }
  await wait();
  try {
    return await fetchText(url, { headers });
  } catch (err) {
    if (err instanceof HttpError && err.status === 429) coolingUntil = Date.now() + COOLDOWN_MS;
    throw err;
  }
}

export const linkedin: Source = {
  id: 'linkedin',
  label: 'LinkedIn',
  enabled: () => true,
  pollMinutes: () => config.linkedinPollMinutes,
  combineQueries: true,

  async search(query, profile) {
    const jobs: RawJob[] = [];
    // 10 results per page; a combined OR query can fill a few pages
    for (let page = 0; page < 4; page++) {
      const found = await searchPage(query, profile.location.searchWhere, profile.location.radiusKm, page * 10, jobs);
      if (found < 10) break;
    }
    return jobs;
  },

  async details(sourceId) {
    const $ = cheerio.load(await get(`${POSTING}/${sourceId}`));
    const description = $('.show-more-less-html__markup').text().replace(/\s+\n/g, '\n').trim();
    const criteria = $('.description__job-criteria-item')
      .map((_, el) => {
        const name = $(el).find('.description__job-criteria-subheader').text().trim();
        const value = $(el).find('.description__job-criteria-text').text().trim();
        return name && value ? `${name}: ${value}` : '';
      })
      .get()
      .filter(Boolean)
      .join('\n');
    return [description, criteria].filter(Boolean).join('\n\n') || undefined;
  },
};

async function searchPage(query: string, where: string, radiusKm: number, start: number, jobs: RawJob[]): Promise<number> {
  const params = new URLSearchParams({
    keywords: query,
    location: where,
    distance: String(Math.max(5, Math.round(radiusKm / 1.609))), // miles
    f_TPR: 'r259200', // posted in the last 3 days
    start: String(start),
  });
  const $ = cheerio.load(await get(`${SEARCH}?${params}`));
  let found = 0;
  $('div.base-card').each((_, el) => {
    found++;
    const card = $(el);
    const id = card.attr('data-entity-urn')?.split(':').pop();
    const title = card.find('.base-search-card__title').text().trim();
    const href = card.find('a.base-card__full-link').attr('href');
    if (!id || !title || !href) return;
    jobs.push({
      source: 'linkedin',
      sourceId: id,
      title,
      company: card.find('.base-search-card__subtitle').text().trim() || undefined,
      location: card.find('.job-search-card__location').text().trim() || undefined,
      url: href.split('?')[0]!,
      postedAt: card.find('time').attr('datetime') || undefined,
    });
  });
  return found;
}
