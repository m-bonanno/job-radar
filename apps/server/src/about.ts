import * as cheerio from 'cheerio';
import type { CompanyInfo } from '../../../shared/types.ts';
import { USER_AGENT } from './config.ts';
import { counterKey, getSetting, setSetting } from './db.ts';
import { log } from './log.ts';
import { mentionsPlace } from './text.ts';
import { localDay, weekInMonth, weeklyShare } from './time.ts';
import { loadPage, readCapped, safeFetch } from './net.ts';
import { askJson } from './scorer.ts';
import { braveDue, braveKey } from './settings.ts';
import { companyDomain, isNotCompanySite, siteAddresses, titleMatches } from './site.ts';

export { companyDomain };

// Who the employer is, from public pages: the company's own website (its domain read off the
// posting's contact email or a link in it), its Italian Wikipedia page, and, with a Brave Search
// key, a web search. Only the company name (and town) or the company's own site go out. The local
// AI then sums it up in a sentence or two, used in the card and as evidence for the trust rating.
// Brave's terms don't allow storing search results: they are used for the summary and then dropped
// (held in memory for a day when the AI couldn't sum them up, never in the database).
// The scorer reads only what costs nothing (website, Wikipedia); the Brave search and the summary go to the
// employers of the postings that fit.

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

/** The employer looked up: its name, the town it is searched with, and the key its lookups are cached under */
export interface Employer {
  key: string;
  name: string;
  town: string;
}

// ---- the company's website ---------------------------------------------------------------

async function readSite(domain: string): Promise<CompanyInfo['site']> {
  for (const url of [`https://${domain}/`, `https://www.${domain}/`]) {
    try {
      const res = await safeFetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'text/html', 'Accept-Language': 'it' },
        timeoutMs: 15_000,
      });
      if (!res.ok || !(res.headers.get('content-type') ?? '').includes('html')) {
        // Not read: the connection is let go now, not when the body would time out
        await res.body?.cancel().catch(() => undefined);
        continue;
      }
      const $ = loadPage(await readCapped(res, 1_000_000));
      const meta = (name: string) => $(`meta[name="${name}"], meta[property="${name}"]`).attr('content')?.trim();
      $('script, style, noscript, svg, iframe').remove();
      // The address is mostly in the footer, one line per element: read before the footer goes
      $('br').replaceWith('\n');
      $('p, li, div, span, h1, h2, h3, h4, h5, h6, tr, td, address, section, article').append('\n');
      const addresses = siteAddresses($('body').text());
      $('nav, header, footer, form').remove();
      const text = $('main').first().text() || $('body').text();
      return {
        url: res.url || url,
        title: clip($('title').first().text().trim(), 160) || undefined,
        description: clip(meta('description') ?? meta('og:description') ?? '', 400) || undefined,
        text: clip(text.replace(/\s+/g, ' ').trim(), 1500) || undefined,
        addresses,
      };
    } catch {
      // not reachable this way: try the next
    }
  }
  return undefined;
}

// ---- Wikipedia -----------------------------------------------------------------------------

/** What a page about a company tends to say of itself */
const COMPANY_WORDS = /aziend|societ|impres|grupp|agenzia|multinazional|cooperativ|catena|marchio|holding|banca|compagnia|supermercat|distribuzion|produttore|industria|fabbrica|S\.p\.A|retail|negozi/i;

async function wikipedia(company: string): Promise<CompanyInfo['wiki']> {
  const api = new URL('https://it.wikipedia.org/w/api.php');
  api.search = new URLSearchParams({ action: 'query', list: 'search', srsearch: company, srlimit: '3', format: 'json', srnamespace: '0' }).toString();
  const headers = { 'User-Agent': USER_AGENT, 'Api-User-Agent': USER_AGENT };
  const res = await fetch(api, { headers, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Wikipedia HTTP ${res.status}`);
  const hits = ((await res.json()) as { query?: { search?: { title: string }[] } }).query?.search ?? [];
  for (const { title } of hits.filter((h) => titleMatches(company, h.title))) {
    const r = await fetch(`https://it.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`, {
      headers, signal: AbortSignal.timeout(15_000),
    });
    if (!r.ok) continue;
    const page = (await r.json()) as {
      type?: string; title: string; description?: string; extract?: string; content_urls?: { desktop?: { page?: string } };
    };
    if (page.type === 'disambiguation' || !page.extract) continue;
    if (!COMPANY_WORDS.test(`${page.description ?? ''} ${page.extract.slice(0, 300)}`)) continue;
    return {
      title: page.title,
      description: page.description,
      extract: clip(page.extract, 600),
      url: page.content_urls?.desktop?.page ?? `https://it.wikipedia.org/wiki/${encodeURIComponent(title)}`,
    };
  }
  return undefined;
}

// ---- Brave Search (optional, with the user's key) -------------------------------------------

/** Searches a month at most: Brave's monthly free credit covers about 1000 */
const BRAVE_MONTHLY = 900;
let lastBraveAt = 0;
/** The month's and the week's counters, in local time like the rest of the app (a week across two months is two) */
const braveMonthKey = () => counterKey('braveMonth');
const braveWeekKey = () => counterKey('braveWeek');
/** The last Brave failure ("HTTP 401", "rete"), cleared by a search that works: a company refresh stops on it */
let braveError: string | null = null;
export const braveLastError = () => braveError;
/** One search at a time, 1.2 s apart: the scorer, the workplace loop and a company refresh may all ask */
let braveChain: Promise<unknown> = Promise.resolve();

/**
 * Brave searches made this month and this week, the monthly maximum, and this week's share of it: the month
 * spread over its weeks, so a big company search can't use up the month at once
 */
export function braveUsage(): { used: number; monthly: number; week: number; weekly: number } {
  const used = Number(getSetting(braveMonthKey()) ?? 0);
  // A week that began on the 1st holds all of the month's searches (also those made before this counter existed)
  const weekStartsMonth = weekInMonth(localDay(new Date())).start.endsWith('-01');
  const week = Number(getSetting(braveWeekKey()) ?? (weekStartsMonth ? used : 0));
  return { used, monthly: BRAVE_MONTHLY, week, weekly: weeklyShare(BRAVE_MONTHLY, used - week, localDay(new Date())) };
}

/** Searches still allowed now: within this week's share and the month's maximum */
export function braveLeft(): number {
  const u = braveUsage();
  return Math.max(0, Math.min(u.monthly - u.used, u.weekly - u.week));
}

/** A remote job's employer ("remoto"): no town to search with, nor to check the results against */
const placeless = (town: string) => town === 'remoto' || !town.trim();

function braveSearch(company: string, town: string): Promise<CompanyInfo['web']> {
  const run = braveChain.then(() => braveSearchNow(company, town));
  braveChain = run.catch(() => undefined);
  return run;
}

async function braveSearchNow(company: string, town: string): Promise<CompanyInfo['web']> {
  const key = braveKey();
  if (!key) return undefined;
  if (braveLeft() === 0) return undefined;
  await sleep(lastBraveAt + 1200 - Date.now());
  lastBraveAt = Date.now();
  const url = new URL('https://api.search.brave.com/res/v1/web/search');
  // A remote job: the name alone
  const q = placeless(town) ? `"${company}"` : `"${company}" ${town}`;
  url.search = new URLSearchParams({ q, country: 'IT', search_lang: 'it', count: '10' }).toString();
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { 'X-Subscription-Token': key, Accept: 'application/json', 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    braveError = 'rete';
    throw err;
  }
  if (!res.ok) {
    braveError = `HTTP ${res.status}`;
    throw new Error(`Brave Search HTTP ${res.status}`);
  }
  braveError = null;
  // Counted once Brave answered: a refused key or a network failure doesn't use up the searches
  const { used, week } = braveUsage();
  setSetting(braveMonthKey(), String(used + 1));
  setSetting(braveWeekKey(), String(week + 1));
  const results = ((await res.json()) as { web?: { results?: { title: string; url: string; description?: string }[] } }).web?.results ?? [];
  const text = (html: string) => cheerio.load(`<p>${html}</p>`).text();
  const found = results
    .map((r) => ({ title: clip(text(r.title), 160), url: r.url, snippet: clip(text(r.description ?? ''), 300) }))
    // Job sites and job pages only repeat the postings (and their guesses about who posted them), and they always
    // name the town, so they would pass the check below where a homepage often doesn't: not about the company
    .filter((r) => !isNotCompanySite(new URL(r.url).hostname) && !looksLikePosting(r))
    .slice(0, 5);
  // A local business: only results that name its town (a namesake elsewhere, like a big company abroad,
  // would end up in its "chi è"). Remote jobs have no town to check.
  if (placeless(town)) return found;
  return found.filter((r) => mentionsPlace(`${r.title} ${r.snippet} ${r.url}`, town));
}

type Web = NonNullable<CompanyInfo['web']>;

/** Brave's results: `at` is when Brave was asked; `held`, kept from a search whose summary failed */
interface Results {
  web: Web;
  at: string;
  held?: boolean;
}

/**
 * Brave's results that the AI couldn't sum up, by employer key, for the next summary of that employer: in memory
 * only (Brave's terms don't allow storing them), for a day at most, the oldest dropped first. After a restart the
 * summary is made from the website and Wikipedia.
 */
const HELD_MS = 86_400_000;
const HELD_MAX = 100;
const held = new Map<string, { web: Web; at: string }>();

const heldFresh = (h: { at: string }, now: number) => now - Date.parse(h.at) < HELD_MS;

function hold(key: string, web: Web, at: string): void {
  const now = Date.now();
  held.delete(key);
  for (const [k, h] of held) if (!heldFresh(h, now)) held.delete(k);
  held.set(key, { web, at });
  // A Map keeps the order of insertion: the first ones are the oldest
  for (const k of held.keys()) {
    if (held.size <= HELD_MAX) break;
    held.delete(k);
  }
}

/** Results held for this employer, taken out (a summary that fails again holds them again) */
function takeHeld(key: string): Results | undefined {
  const h = held.get(key);
  held.delete(key);
  return h && heldFresh(h, Date.now()) ? { ...h, held: true } : undefined;
}

/** Are Brave's results waiting in memory for this employer's summary? */
export function hasHeldResults(key: string): boolean {
  const h = held.get(key);
  return !!h && heldFresh(h, Date.now());
}

const POSTING_WORDS = new RegExp([
  'offert[ae] di lavoro', 'annunc[io] di lavoro', 'lavora con noi', 'lavorare con noi', 'posizion[ei] apert[ae]', '\\bcandidat\\w*',
  '\\bcurriculum\\b', '\\bcareers?\\b', '\\bcarriere\\b', '\\bhiring\\b', '\\bassumiamo\\b', '\\bassunzion\\w*',
  '\\b(?:ri)?cerca(?:no|mo)?\\s+(?:personale|addett|commess|impiegat|segretari|operai|camerier|barist|figur[ae]\\b)',
].join('|'), 'i');
const POSTING_PATH = /\/(?:jobs?|careers?|carriere|lavoro|lavora-con-noi|lavora_con_noi|offerte(?:-di-lavoro)?|annunci|posizioni(?:-aperte)?|candidature)(?:[/?#._-]|$)/i;

/** A search result about a job (a posting, a careers page) rather than about the company */
export function looksLikePosting(r: { title: string; url: string; snippet: string }): boolean {
  let path = '';
  try {
    path = new URL(r.url).pathname;
  } catch {
    // not a URL: judged on the words
  }
  return POSTING_PATH.test(path) || POSTING_WORDS.test(`${r.title} ${r.snippet}`);
}

// ---- together ------------------------------------------------------------------------------

const ABOUT_SYSTEM = `You read what public pages say about one employer named in a job posting: its website, its
Italian Wikipedia page, web search results. In "about" write in Italian one or two short sentences (max ~40 words) on
who it is: what it does, its sector, how big, where. Only what the sources say about THIS company (same name, same
place); if they are about something else or say nothing useful, write "". If they describe a business that cannot be
the one hiring in the POSTING line (another trade, another place), it is a namesake: write "". Ignore job postings,
careers pages and job sites among the sources, and never mention open positions, hiring or candidates: say who the
company is, not who it looks for. Never invent. Reply with JSON only.`;

/** What the posting says, for telling the employer from a namesake: its title and how it describes the business */
export interface AboutContext {
  title: string;
  employerAbout?: string | null;
}

/** The parts of what was found that the summary is made from (a site's text changes too often to count) */
const sourcesKey = (info: CompanyInfo) => JSON.stringify([
  info.site && [info.site.url, info.site.title, info.site.description],
  info.wiki && [info.wiki.title, info.wiki.description, info.wiki.extract],
]);

/** Sources as text, for the summary and for the scorer's COMPANY CHECK */
export function describeInfo(info: CompanyInfo): string[] {
  const lines: string[] = [];
  if (info.site) {
    lines.push(`Own website (from the posting's contact): ${info.site.url}${info.site.title ? ` — "${info.site.title}"` : ''}`
      + `${info.site.description ? `: ${info.site.description}` : ''}`);
  }
  if (info.wiki) lines.push(`Italian Wikipedia page "${info.wiki.title}"${info.wiki.description ? ` (${info.wiki.description})` : ''}: ${info.wiki.extract}`);
  for (const r of info.web ?? []) lines.push(`Web result: ${r.title} (${new URL(r.url).hostname}): ${r.snippet}`);
  return lines;
}

type Attempt = <T>(fn: () => Promise<T>) => Promise<T | undefined>;

/** Lookups that may fail: a failure is logged and collected, and that lookup gives nothing */
function attempts(company: string): { attempt: Attempt; failures: unknown[] } {
  const failures: unknown[] = [];
  const attempt: Attempt = async (fn) => {
    try {
      return await fn();
    } catch (err) {
      failures.push(err);
      log('[about]', company, err instanceof Error ? err.message : err);
      return undefined;
    }
  };
  return { attempt, failures };
}

/**
 * What costs nothing: the company's own website (its domain read off the posting) and its Wikipedia page. The
 * previous summary and Brave search carry over (what Brave found lives on in the summary); the summary counts as
 * done only while the sources it was made from are the same.
 */
async function readFree(company: string, posting: string, previous: CompanyInfo | undefined, attempt: Attempt): Promise<CompanyInfo> {
  const info: CompanyInfo = { checkedAt: new Date().toISOString() };
  const domain = companyDomain(company, posting);
  if (domain) {
    info.site = await attempt(() => readSite(domain));
    // Not read: the next postings naming it don't try again until this lookup expires
    if (!info.site) info.siteTried = { domain, at: info.checkedAt };
  }
  info.wiki = await attempt(() => wikipedia(company));
  if (previous?.braveAt) info.braveAt = previous.braveAt;
  if (previous?.about) info.about = previous.about;
  if (previous?.summarized && sourcesKey(info) === sourcesKey(previous)) info.summarized = true;
  return info;
}

/**
 * Brave's results (undefined: not asked, it failed, or none held) and the AI's summary of all that is known, into
 * `info`
 */
async function sumUp(employer: Employer, info: CompanyInfo, results: Results | undefined, context?: AboutContext): Promise<CompanyInfo> {
  // Asked (even with no results): this company won't be offered for another Brave search, whatever becomes of
  // the summary (searched is searched). Held results were counted when they were asked for.
  if (results && !results.held) info.braveAt = results.at;
  // Nothing new to sum up: the summary stays as it was, without asking the AI again (and without feeding the old
  // summary back to it, which would only repeat and drift)
  if (!results && info.summarized) return info;
  const before = info.about;
  info.web = results?.web;
  delete info.about;
  delete info.summarized;
  await summarize(employer.name, employer.town, info, context);
  if (info.summarized === false) {
    // The AI didn't answer: the summary it had stays, and what Brave found waits in memory for the next attempt
    if (before) info.about = before;
    if (results?.web.length) hold(employer.key, results.web, results.at);
  }
  // Search results are not kept (Brave's terms): only the summary made from them
  delete info.web;
  return info;
}

/** Brave's answer, or else what it found earlier for a summary that failed */
const resultsOf = (employer: Employer, web: Web | undefined, at: string): Results | undefined => {
  if (web === undefined) return takeHeld(employer.key);
  // Newer results replace held ones
  held.delete(employer.key);
  return { web, at };
};

/**
 * Look the company up (website, Wikipedia, web search) and have the local AI sum it up. Brave is asked when
 * `forceBrave` or when its interval has passed since `previous`. Throws when a lookup failed and nothing was
 * found (then it isn't cached and is tried again later).
 */
export async function lookupCompanyInfo(
  employer: Employer, posting: string, previous?: CompanyInfo, forceBrave = false, context?: AboutContext,
): Promise<CompanyInfo> {
  const { attempt, failures } = attempts(employer.name);
  const info = await readFree(employer.name, posting, previous, attempt);
  // Brave again only after the interval chosen in Impostazioni (3 months unless set): meanwhile what it found
  // lives on in the previous summary
  const web = forceBrave || braveDue(previous?.braveAt) ? await attempt(() => braveSearch(employer.name, employer.town)) : undefined;
  if (failures.length && !info.site && !info.wiki && !web) throw failures[0];
  return sumUp(employer, info, resultsOf(employer, web, info.checkedAt), context);
}

/**
 * The scorer's lookup: only what costs nothing (the website and Wikipedia), never a Brave search or the AI's
 * summary: those go to the postings that fit (completeInfo). Throws when a lookup failed and nothing was found.
 */
export async function freeLookup(company: string, posting: string, previous?: CompanyInfo): Promise<CompanyInfo> {
  const { attempt, failures } = attempts(company);
  const info = await readFree(company, posting, previous, attempt);
  if (failures.length && !info.site && !info.wiki) throw failures[0];
  return info;
}

/**
 * For a posting that fits: what the scorer doesn't spend, added to what is cached. A Brave search when `brave`
 * (the caller checked its interval and budget), else the results held from a search whose summary failed, and
 * the AI's summary when there is anything new to sum up.
 */
export async function completeInfo(employer: Employer, cached: CompanyInfo, brave: boolean, context?: AboutContext): Promise<CompanyInfo> {
  const at = new Date().toISOString();
  const { attempt } = attempts(employer.name);
  const web = brave ? await attempt(() => braveSearch(employer.name, employer.town)) : undefined;
  return sumUp(employer, { ...cached }, resultsOf(employer, web, at), context);
}

/**
 * The company's website, read when a later posting names it and the cached lookup had none; summed up again with
 * the rest for the next posting that fits
 */
export async function addSite(info: CompanyInfo, domain: string): Promise<boolean> {
  const site = await readSite(domain).catch(() => undefined);
  if (!site) return false;
  info.site = site;
  delete info.summarized;
  return true;
}

/**
 * A website read before its addresses were looked for (#110): read again once for them, the rest kept as it was (so
 * the summary isn't made again). Not reachable now: no addresses, until the lookup expires and the site is read anew.
 */
export async function addSiteAddresses(info: CompanyInfo): Promise<void> {
  if (!info.site || info.site.addresses) return;
  const again = await readSite(new URL(info.site.url).hostname.replace(/^www\./, '')).catch(() => undefined);
  info.site.addresses = again?.addresses ?? [];
}

/** The AI's one or two sentences, when there is something to sum up (left out if the AI is unavailable) */
export async function summarize(company: string, town: string, info: CompanyInfo, context?: AboutContext): Promise<void> {
  const sources = describeInfo(info);
  if (!sources.length) return;
  // The text of its own site says the most about a small business (only here: the scorer gets the summary)
  if (info.site?.text) sources.push(`Text of its website: ${info.site.text}`);
  const posting = context
    ? `\nPOSTING: "${context.title}"${context.employerAbout ? `, describing the employer as "${context.employerAbout}"` : ''}`
    : '';
  try {
    const out = await askJson<{ about: string }>(ABOUT_SYSTEM, `EMPLOYER: ${company} (${town})${posting}\n\n${sources.join('\n\n')}`, 'company_about', {
      type: 'object', properties: { about: { type: 'string', maxLength: 320 } }, required: ['about'],
    }, 200);
    info.about = out.about.trim() || undefined;
    info.summarized = true;
  } catch (err) {
    info.summarized = false;
    log('[about] summary:', err instanceof Error ? err.message : err);
  }
}
