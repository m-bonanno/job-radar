import { config, USER_AGENT } from '../config.ts';
import { getSetting, setSetting } from '../db.ts';
import { log } from '../log.ts';
import { readCapped } from '../net.ts';
import { readPage } from '../pages.ts';
import { listProfiles } from '../profiles.ts';
import { cliclavoroEnabled } from '../settings.ts';
import type { RawJob, Source } from '../types.ts';
import { CLICLAVORO_HOST, isListing, offerUrl, provincesFor } from './cliclavoro-map.ts';
import { HttpError, SourcePausedError, throttle } from './http.ts';

// ClicLavoro Veneto (#117): the offers of the Veneto job centres, from the public HTML page the regional portal
// embeds (`robots.txt` allows it; its legal notes allow personal, non-commercial reuse citing the source). No
// login, no API: read slowly, saying who we are. Off until switched on in Impostazioni, and only for profiles
// near Veneto. When the site refuses (403, 429, 503) it pauses for an hour, doubling up to 12; the pause survives
// restarts and resets after a search that works.

const PAGE_SIZE = 12;
/** Pages per search word and province: newest first, so two cover what was published between two runs */
const MAX_PAGES = 2;
const COOLDOWN_MIN_MS = 3_600_000;
const COOLDOWN_MAX_MS = 12 * 3_600_000;
const STATE_KEY = 'cliclavoro:cooldown';

const headers = { 'User-Agent': USER_AGENT, 'Accept-Language': 'it-IT,it;q=0.9' };
const wait = throttle(4000, 2000);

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
  log(`[cliclavoro] ${why}: pausing ${Math.round(ms / 60_000)} min`);
  return new SourcePausedError(cooldown.until, `rate limited (${why})`);
}

async function get(path: string): Promise<string> {
  if (Date.now() < cooldown.until) throw new SourcePausedError(cooldown.until);
  await wait();
  const url = `${CLICLAVORO_HOST}${path}`;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
  if ([403, 429, 503].includes(res.status)) throw block(`HTTP ${res.status}`);
  if (!res.ok) throw new HttpError(res.status, url);
  return readCapped(res, 3_000_000);
}

/** Some profile lives near Veneto: otherwise the source has nothing to search (and isn't shown as finding nothing) */
const someProfileNear = () => listProfiles().some((p) => provincesFor(p).length > 0);

export const cliclavoro: Source = {
  id: 'cliclavoro',
  enabled: () => cliclavoroEnabled() && someProfileNear(),
  unused: () => (cliclavoroEnabled() ? 'Accesa, ma nessun profilo abita in Veneto o vicino' : undefined),
  // The job centres publish a few times a day: every 6 hours is enough
  pollMinutes: () => Math.max(config.pollMinutes, 360),
  pausedUntil: () => (cooldown.until > Date.now() ? cooldown.until : 0),
  backingOff: () => cooldown.lastMs > 0,
  minManualGapMinutes: 60,
  places: provincesFor,

  async search(query, profile) {
    const jobs: RawJob[] = [];
    for (const prov of provincesFor(profile)) {
      for (let page = 0; page < MAX_PAGES; page++) {
        const params = new URLSearchParams({ q: query, prov: String(prov), offset: String(page * PAGE_SIZE), max: String(PAGE_SIZE) });
        const html = await get(`/cpi/ricercaOfferte/index?${params}`);
        if (!isListing(html)) throw new Error('la pagina di ricerca non ha la forma attesa');
        if (cooldown.lastMs) {
          cooldown.lastMs = 0;
          saveCooldown();
        }
        const { jobs: found, shown } = await readPage('cliclavoroListing', html);
        jobs.push(...found);
        if (shown < PAGE_SIZE) break;
      }
    }
    return jobs;
  },

  // The listing has only the title, town and date: the whole offer is on its own page
  async details(sourceId) {
    if (!/^\d+$/.test(sourceId)) return undefined;
    return readPage('cliclavoroOffer', await get(new URL(offerUrl(sourceId)).pathname));
  },
};

/** The page answered, but isn't an offer's page: nothing is concluded from it (expiry.ts) */
export class UnexpectedPageError extends Error {}

/** Whether an offer is still open, from its page (expiry.ts, once a day for the offers still to look at) */
export async function cliclavoroOfferState(rif: string): Promise<'open' | 'closed'> {
  const html = await get(new URL(offerUrl(rif)).pathname);
  let state;
  try {
    state = await readPage('cliclavoroState', html);
  } catch {
    // Not readable: a page in another shape too, not the site out of reach
  }
  if (!state) throw new UnexpectedPageError('la pagina dell\'offerta non ha la forma attesa');
  return state;
}
