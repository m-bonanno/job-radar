import { loadPage } from '../net.ts';
import { withFields } from '../text.ts';
import type { RawJob } from '../types.ts';

// LinkedIn's public pages, read without the network (linkedin.ts asks for them): a page of search results and a
// posting's own. `blocked`: a login wall or a bot check came instead.

const LOOKS_BLOCKED = /authwall|\/checkpoint\/|captcha|challenge-form|<form[^>]*login/i;

/** A search page: its postings, and how many it showed (10 on a full page) */
export function parseSearch(html: string): { jobs: RawJob[]; shown: number; blocked: boolean } {
  const $ = loadPage(html);
  const cards = $('div.base-card');
  const jobs: RawJob[] = [];
  cards.each((_, el) => {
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
  return { jobs, shown: cards.length, blocked: cards.length === 0 && LOOKS_BLOCKED.test(html) };
}

/** A posting's page: its description, then its criteria as «Name: value» */
export function parsePosting(html: string): { text?: string; blocked: boolean } {
  const $ = loadPage(html);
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
  return { text: withFields(description, criteria), blocked: !description && LOOKS_BLOCKED.test(html) };
}
