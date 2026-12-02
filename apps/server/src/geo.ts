import { config, USER_AGENT } from './config.ts';
import { getPlace, matchesForDistance, normalize, savePlace, setDistance } from './db.ts';
import { broadcast } from './events.ts';
import { DEFAULT_VAGUE_PLACES, REMOTE } from './filters.ts';
import { throttle } from './sources/http.ts';
import type { Profile } from './types.ts';
import { log } from './log.ts';
import { listProfiles, saveProfile } from './profiles.ts';

// Positions from OpenStreetMap (Nominatim) and straight-line distances.
// Policy (operations.osmfoundation.org/policies/nominatim): at most 1 request/second, an identifying
// User-Agent, results cached, and periodic background work kept to a few requests a minute. So what
// the user asks for (the home address, a workplace typed by hand) goes at 1/s, everything done in the
// background (towns of new postings, workplaces) at most one every 15 s. NOMINATIM_ENABLED=false turns
// it off; NOMINATIM_URL points to another instance. Privacy: the home address is looked up once, when
// it is set; its coordinates stay in the profile file and distances are computed here.

const PLACE_CACHE_DAYS = 90;
const waitAny = throttle(1100);
const waitBackground = throttle(15_000);

export const osmEnabled = () => config.osm.enabled;

/** user: someone is waiting for the answer now (1 request/s); background: one every 15 s */
export type MapPriority = 'user' | 'background';

export interface Coords {
  lat: number;
  lon: number;
}

export interface NominatimHit {
  name?: string;
  category?: string;
  type?: string;
  display_name: string;
  lat: string;
  lon: string;
}

/** Nominatim viewbox ("west,north,east,south") of about `km` around a point, for bounded searches */
export function viewboxAround(c: Coords, km: number): string {
  const dLat = km / 111;
  const dLon = km / (111 * Math.cos((c.lat * Math.PI) / 180));
  return [c.lon - dLon, c.lat + dLat, c.lon + dLon, c.lat - dLat].map((n) => n.toFixed(4)).join(',');
}

/**
 * One Nominatim search in Italy; throws when the service doesn't answer properly or is turned off (callers
 * don't cache that). `viewbox` limits the results to that box (bounded search). `user` = asked for by the
 * user right now (1 request/s); background lookups wait their turn (one every 15 s).
 */
export async function nominatim(query: string, limit = 5, viewbox?: string, priority: MapPriority = 'background'): Promise<NominatimHit[]> {
  if (!osmEnabled()) throw new Error('OpenStreetMap disattivato (NOMINATIM_ENABLED=false)');
  if (priority === 'background') await waitBackground();
  await waitAny();
  const params = new URLSearchParams({ format: 'jsonv2', limit: String(limit), countrycodes: 'it', q: query });
  if (viewbox) {
    params.set('viewbox', viewbox);
    params.set('bounded', '1');
  }
  if (config.osm.email) params.set('email', config.osm.email);
  // Nominatim sometimes stalls for a while: wait longer, and try once more on a timeout or network error
  const get = () => fetch(`${config.osm.nominatimUrl}?${params}`, {
    headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'it' },
    signal: AbortSignal.timeout(25_000),
  });
  let res: Response;
  try {
    res = await get();
  } catch {
    await waitAny();
    res = await get();
  }
  if (!res.ok) throw new Error(`Nominatim HTTP ${res.status}`);
  const hits = (await res.json()) as NominatimHit[];
  if (!Array.isArray(hits)) throw new Error('Nominatim: unexpected answer');
  return hits;
}

export function coordsOf(hit: Pick<NominatimHit, 'lat' | 'lon'> | undefined): Coords | null {
  const lat = Number(hit?.lat);
  const lon = Number(hit?.lon);
  return hit && Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
}

/** The home address (asked for once, when it is set). Null when not found; throws when the service is down. */
export async function geocodeAddress(address: string): Promise<(Coords & { found: string }) | null> {
  const hit = (await nominatim(address, 1, undefined, 'user'))[0];
  const coords = coordsOf(hit);
  // "Via Roma, Centro, Milano, Lombardia, 20121, Italia" without the country
  return coords && hit ? { ...coords, found: hit.display_name.replace(/,\s*Italia$/, '') } : null;
}

/**
 * Position of a job's location ("Rho (MI)"): the town or district centre, cached.
 * Null for locations too vague to place ("Umbria, Italia") or not found.
 */
export async function placeCoords(location: string, vaguePlaces = DEFAULT_VAGUE_PLACES, priority: MapPriority = 'background'): Promise<Coords | null> {
  const key = normalize(location);
  let rest = ` ${key} `;
  for (const place of vaguePlaces) {
    const v = normalize(place);
    if (v) rest = rest.split(` ${v} `).join(' ');
  }
  if (rest.trim() === '') return null;

  const cached = getPlace(key);
  if (cached && Date.now() - Date.parse(cached.checked_at) < PLACE_CACHE_DAYS * 86_400_000) {
    return cached.found ? { lat: cached.lat!, lon: cached.lon! } : null;
  }
  if (!osmEnabled()) return null;
  try {
    // "Rho (MI)" as written, else only the town ("Vaiano (Prato) Toscana" -> "Vaiano")
    const town = location.split(/[,(]/)[0]!.trim();
    let coords = coordsOf((await nominatim(location.replace(/[()]/g, ' '), 1, undefined, priority))[0]);
    if (!coords && town && town !== location.trim()) coords = coordsOf((await nominatim(town, 1, undefined, priority))[0]);
    savePlace(key, coords);
    return coords;
  } catch (err) {
    // Not cached: tried again next time
    log('[geo]', err instanceof Error ? err.message : err);
    return null;
  }
}

/** Straight-line distance in km (haversine) */
export function haversineKm(a: Coords, b: Coords): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

export interface Distance {
  km: number;
  /** Measured to the company's address (true) or to the town or district centre (false) */
  precise: boolean;
}

export const homeCoords = (profile: Profile): Coords | null =>
  profile.home?.lat !== undefined && profile.home.lon !== undefined ? { lat: profile.home.lat, lon: profile.home.lon } : null;

/** Distance of a job from the profile's home: to the company when found on the map, else to its location */
export async function jobDistance(
  job: { title: string; location: string | null },
  profile: Profile,
  company: Coords | null,
): Promise<Distance | null> {
  const home = homeCoords(profile);
  if (!home) return null;
  if (REMOTE.test(normalize(job.location ?? '')) || REMOTE.test(normalize(job.title))) return null;
  const target = company ?? (job.location ? await placeCoords(job.location, profile.location.vaguePlaces) : null);
  if (!target) return null;
  return { km: Math.round(haversineKm(home, target) * 10) / 10, precise: company !== null };
}

/** For the LLM prompt */
export function describeDistance(d: Distance | null): string {
  if (!d) return 'Distance from the candidate\'s home: unknown.';
  return `Distance from the candidate's home: ~${d.km < 10 ? d.km : Math.round(d.km)} km in a straight line (${d.precise ? 'company address' : 'town centre'}).`;
}

// One recompute at a time; a request during a run starts another one when it ends
const recomputing = new Map<string, Profile | undefined>();

/** Recompute every match's distance after the home changed (in the background), then tell the UI */
export async function recomputeDistances(profile: Profile): Promise<void> {
  if (recomputing.has(profile.id)) {
    recomputing.set(profile.id, profile);
    return;
  }
  recomputing.set(profile.id, undefined);
  try {
    for (const m of matchesForDistance(profile.id)) {
      const company = m.company_lat !== null && m.company_lon !== null ? { lat: m.company_lat, lon: m.company_lon } : null;
      const d = await jobDistance(m, profile, company);
      setDistance(m.job_id, profile.id, d?.km ?? null, d?.precise ?? false);
    }
    broadcast('jobs', { profileId: profile.id });
  } catch (err) {
    log('[geo] distances:', err instanceof Error ? err.message : err);
  } finally {
    const again = recomputing.get(profile.id);
    recomputing.delete(profile.id);
    if (again) void recomputeDistances(again);
  }
}

// ---- the profile's home ----------------------------------------------------

const HOME_NOT_FOUND = 'Indirizzo non trovato: controlla via e numero civico';
export const MAPS_DOWN = 'Servizio mappe non raggiungibile: riprovo più tardi';

/**
 * Give the profile's home its coordinates: the ones already known for the same address,
 * else one lookup of the address (the only time it leaves this machine). Returns a warning
 * for the UI when the address can't be placed.
 */
export async function locateHome(profile: Profile, before: Profile | undefined): Promise<string | undefined> {
  const home = profile.home;
  if (!home) return undefined;
  delete home.lat;
  delete home.lon;
  delete home.found;
  const known = before?.home;
  if (known?.address === home.address && known.lat !== undefined && known.lon !== undefined) {
    home.lat = known.lat;
    home.lon = known.lon;
    if (known.found) home.found = known.found;
    return undefined;
  }
  try {
    const place = await geocodeAddress(home.address);
    if (!place) return HOME_NOT_FOUND;
    home.lat = place.lat;
    home.lon = place.lon;
    home.found = place.found;
    return undefined;
  } catch (err) {
    log('[geo] home:', err instanceof Error ? err.message : err);
    return MAPS_DOWN;
  }
}

/** At startup: a home address set by hand in the profile file gets its coordinates once; then distances are brought up to date */
export async function initDistances(): Promise<void> {
  for (const profile of listProfiles()) {
    if (!profile.home) continue;
    if (profile.home.lat === undefined) {
      const warning = await locateHome(profile, undefined);
      if (warning) {
        log(`[geo] ${profile.id}: ${warning}`);
        continue;
      }
      saveProfile(profile);
      log(`[geo] ${profile.id}: home located`);
    }
    await recomputeDistances(profile);
  }
}
