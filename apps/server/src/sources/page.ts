import type { CheerioAPI } from 'cheerio';
import { loadPage } from '../net.ts';
import { stripHtml } from './http.ts';

// Reading one job page that the user linked (no crawling: one page they chose). Many job pages embed
// a schema.org JobPosting in JSON-LD (what search engines read): the most reliable source of title,
// company, place, contract, pay and date. Otherwise the page's main text.

export interface PageJob {
  title?: string;
  company?: string;
  location?: string;
  description?: string;
  salary?: string;
  contract?: string;
  postedAt?: string;
  /** Read from the page's schema.org JobPosting (false: only its heading and main text) */
  structured: boolean;
}

type Json = Record<string, unknown>;

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** schema.org JobPosting objects in the page's JSON-LD blocks (also inside @graph or arrays) */
function jobPostings($: CheerioAPI): Json[] {
  const found: Json[] = [];
  const visit = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === 'object') {
      const o = v as Json;
      const type = o['@type'];
      if (type === 'JobPosting' || (Array.isArray(type) && type.includes('JobPosting'))) found.push(o);
      if (o['@graph']) visit(o['@graph']);
    }
  };
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      visit(JSON.parse($(el).text()));
    } catch {
      // a broken block: skip it
    }
  });
  return found;
}

function place(loc: unknown): string | undefined {
  const first = Array.isArray(loc) ? loc[0] : loc;
  const address = (first as Json | undefined)?.address as Json | string | undefined;
  if (typeof address === 'string') return str(address);
  const parts = [address?.addressLocality, address?.addressRegion].map(str).filter(Boolean);
  return parts.length ? parts.join(', ') : undefined;
}

function salary(v: unknown): string | undefined {
  const s = v as Json | undefined;
  const value = s?.value as Json | number | undefined;
  const currency = str(s?.currency)?.replace(/^EUR$/i, '€') ?? '€';
  if (typeof value === 'number') return `${value} ${currency}`;
  if (!value) return undefined;
  const min = value.minValue ?? value.value;
  const max = value.maxValue;
  const unit = ({ HOUR: 'ora', DAY: 'giorno', WEEK: 'settimana', MONTH: 'mese', YEAR: 'anno' } as Record<string, string>)[String(value.unitText ?? '')];
  if (min === undefined) return undefined;
  return `${min}${max !== undefined && max !== min ? ` - ${max}` : ''} ${currency}${unit ? `/${unit}` : ''}`;
}

/** schema.org employment types, as a posting says them in Italian (other values are kept as written) */
const EMPLOYMENT: Record<string, string> = {
  FULL_TIME: 'Tempo pieno', PART_TIME: 'Part-time', TEMPORARY: 'Tempo determinato', CONTRACTOR: 'Collaborazione',
  INTERN: 'Stage', PER_DIEM: 'A giornata', VOLUNTEER: 'Volontariato', OTHER: 'Altro',
};

function contract(v: unknown): string | undefined {
  const list = (Array.isArray(v) ? v : [v]).map(str).filter((x): x is string => Boolean(x));
  return list.length ? list.map((x) => EMPLOYMENT[x.toUpperCase().replace(/[\s-]+/g, '_')] ?? x).join(', ') : undefined;
}

/** The job described by a page's HTML: its JobPosting data when present, else the main text */
export function readJobPage(html: string): PageJob {
  const $ = loadPage(html);
  const posting = jobPostings($)[0];
  if (posting) {
    return {
      title: str(posting.title),
      company: str((posting.hiringOrganization as Json | undefined)?.name) ?? str(posting.hiringOrganization),
      location: place(posting.jobLocation),
      description: stripHtml(str(posting.description)),
      salary: salary(posting.baseSalary),
      contract: contract(posting.employmentType),
      postedAt: str(posting.datePosted),
      structured: true,
    };
  }
  $('script, style, noscript, nav, header, footer, aside, form, svg, iframe').remove();
  const main = $('main').first().length ? $('main').first() : $('article').first().length ? $('article').first() : $('body');
  const text = main.text().replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
  return { title: str($('h1').first().text()) ?? str($('title').text()), description: text.slice(0, 12_000) || undefined, structured: false };
}
