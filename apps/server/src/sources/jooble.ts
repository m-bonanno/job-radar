import { config } from '../config.ts';
import type { RawJob, Source } from '../types.ts';
import { joobleEnabled, joobleKey } from '../settings.ts';
import { getSetting, setSetting } from '../db.ts';
import { log } from '../log.ts';
import { fetchText, HttpError, SourcePausedError, stripHtml, throttle } from './http.ts';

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
// Jooble answers 429 to quick bursts and when the free key's (undocumented) quota is used up: a few
// seconds between searches, one retry after 30 s, then a pause of 2 hours that doubles on each new
// refusal up to 12; it survives restarts and resets after a successful search.
const wait = throttle(3000, 1000);
const RETRY_AFTER_MS = 30_000;
const PAUSE_MIN_MS = 2 * 3_600_000;
const PAUSE_MAX_MS = 12 * 3_600_000;
const STATE_KEY = 'jooble:cooldown';

const cooldown = ((): { until: number; lastMs: number } => {
  try {
    const saved = JSON.parse(getSetting(STATE_KEY) ?? '{}') as { until?: unknown; lastMs?: unknown };
    return { until: Number(saved.until) || 0, lastMs: Number(saved.lastMs) || 0 };
  } catch {
    return { until: 0, lastMs: 0 };
  }
})();
const saveCooldown = () => setSetting(STATE_KEY, JSON.stringify(cooldown));

function pause(): SourcePausedError {
  const ms = cooldown.lastMs ? Math.min(cooldown.lastMs * 2, PAUSE_MAX_MS) : PAUSE_MIN_MS;
  cooldown.until = Date.now() + ms;
  cooldown.lastMs = ms;
  saveCooldown();
  log(`[jooble] HTTP 429: pausing ${Math.round(ms / 60_000)} min`);
  return new SourcePausedError(cooldown.until);
}

export const jooble: Source = {
  id: 'jooble',
  hasKey: () => Boolean(joobleKey()),
  enabled: () => Boolean(joobleKey()) && joobleEnabled(),
  pollMinutes: () => config.jooblePollMinutes,
  pausedUntil: () => (cooldown.until > Date.now() ? cooldown.until : 0),
  backingOff: () => cooldown.lastMs > 0,

  async search(query, profile) {
    if (cooldown.until > Date.now()) throw new SourcePausedError(cooldown.until);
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
      try {
        raw = await post();
      } catch (again) {
        throw again instanceof HttpError && again.status === 429 ? pause() : again;
      }
    }
    if (cooldown.lastMs) {
      cooldown.lastMs = 0;
      saveCooldown();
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
