import { config } from '../config.ts';
import type { RawJob, Source } from '../types.ts';
import { getSetting, setSetting } from '../db.ts';
import { readCapped } from '../net.ts';
import { readPage } from '../pages.ts';
import { BROWSER_UA, HttpError, SourcePausedError, throttle } from './http.ts';
import { linkedinEnabled } from '../settings.ts';
import type { RemoteArea } from '../../../../shared/types.ts';
import { asRemote } from './freehire-map.ts';
import { log } from '../log.ts';

// Public (logged-out) job search pages. No login, no bot-check bypass: when LinkedIn
// pushes back (429, 999, 403, a redirect to the login wall or a challenge page) we stop
// for 30 minutes, doubling on repeated blocks up to 4 hours. The pause survives restarts.
const SEARCH = 'https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search';
const POSTING = 'https://www.linkedin.com/jobs-guest/jobs/api/jobPosting';
const COOLDOWN_MIN_MS = 30 * 60_000;
const COOLDOWN_MAX_MS = 4 * 3_600_000;
const DETAILS_PER_HOUR = 10;
const STATE_KEY = 'linkedin:cooldown';

const headers = { 'User-Agent': BROWSER_UA, 'Accept-Language': 'it-IT,it;q=0.9,en;q=0.8' };
const wait = throttle(5000, 4000);

// Current pause and the length of the last one (0 after a successful search)
const cooldown = ((): { until: number; lastMs: number } => {
  try {
    const saved = JSON.parse(getSetting(STATE_KEY) ?? '{}') as { until?: unknown; lastMs?: unknown };
    return { until: Number(saved.until) || 0, lastMs: Number(saved.lastMs) || 0 };
  } catch {
    return { until: 0, lastMs: 0 };
  }
})();
const saveCooldown = () => setSetting(STATE_KEY, JSON.stringify(cooldown));

function block(why: string): SourcePausedError {
  const ms = cooldown.lastMs ? Math.min(cooldown.lastMs * 2, COOLDOWN_MAX_MS) : COOLDOWN_MIN_MS;
  cooldown.until = Date.now() + ms;
  cooldown.lastMs = ms;
  saveCooldown();
  log(`[linkedin] ${why}: pausing ${Math.round(ms / 60_000)} min`);
  return new SourcePausedError(cooldown.until, `rate limited (${why})`);
}

function succeeded(): void {
  if (cooldown.lastMs === 0) return;
  cooldown.lastMs = 0;
  saveCooldown();
}

async function get(url: string): Promise<string> {
  if (Date.now() < cooldown.until) throw new SourcePausedError(cooldown.until);
  await wait();
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
  if ([429, 999, 403].includes(res.status)) throw block(`HTTP ${res.status}`);
  if (res.redirected && !new URL(res.url).pathname.startsWith('/jobs-guest/')) throw block('login wall');
  if (!res.ok) throw new HttpError(res.status, url);
  return readCapped(res, 3_000_000);
}

// Full-description fetches: at most DETAILS_PER_HOUR an hour
const detailsAt: number[] = [];

export const linkedin: Source = {
  id: 'linkedin',
  enabled: linkedinEnabled,
  pollMinutes: () => config.linkedinPollMinutes,
  combineQueries: true,
  pausedUntil: () => (cooldown.until > Date.now() ? cooldown.until : 0),
  backingOff: () => cooldown.lastMs > 0,
  minManualGapMinutes: 20,

  async search(query, profile) {
    const jobs: RawJob[] = [];
    // 10 results per page; a combined OR query can fill a few pages
    for (let page = 0; page < 4; page++) {
      const found = await searchPage(query, profile.location.searchWhere, profile.location.radiusKm, page * 10, jobs);
      if (found < 10) break;
    }
    return jobs;
  },

  async searchRemote(query, profile) {
    const jobs: RawJob[] = [];
    // LinkedIn's own remote filter (f_WT=2), in the profile's remote area
    for (let page = 0; page < 2; page++) {
      const found = await searchPage(query, LINKEDIN_AREA[profile.location.remoteArea ?? 'it'], 0, page * 10, jobs, true);
      if (found < 10) break;
    }
    return jobs.map(asRemote);
  },

  async details(sourceId) {
    if (Date.now() < cooldown.until) throw new SourcePausedError(cooldown.until);
    while (detailsAt.length && Date.now() - detailsAt[0]! > 3_600_000) detailsAt.shift();
    if (detailsAt.length >= DETAILS_PER_HOUR) throw new SourcePausedError(detailsAt[0]! + 3_600_000, 'detail limit');
    detailsAt.push(Date.now());
    const { text, blocked } = await readPage('linkedinPosting', await get(`${POSTING}/${sourceId}`));
    if (blocked) throw block('challenge page');
    // No succeeded() here: posting pages often still open while searches are refused, and resetting
    // the pause on them would keep retrying the search every 30 minutes instead of slowing down
    return text;
  },
};

const LINKEDIN_AREA: Record<RemoteArea, string> = { it: 'Italia', eu: 'European Union', americas: 'Americas', world: 'Worldwide' };

async function searchPage(query: string, where: string, radiusKm: number, start: number, jobs: RawJob[], remote = false): Promise<number> {
  const params = new URLSearchParams({
    keywords: query,
    location: where,
    f_TPR: 'r259200', // posted in the last 3 days
    start: String(start),
  });
  if (remote) params.set('f_WT', '2');
  else params.set('distance', String(Math.max(5, Math.round(radiusKm / 1.609)))); // miles
  const { jobs: found, shown, blocked } = await readPage('linkedinSearch', await get(`${SEARCH}?${params}`));
  if (blocked) throw block('challenge page');
  succeeded();
  jobs.push(...found);
  return shown;
}
