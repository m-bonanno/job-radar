import { config, USER_AGENT } from './config.ts';
import { getPlace, normalize, savePlace } from './db.ts';
import { DEFAULT_VAGUE_PLACES, REMOTE } from './filters.ts';
import { throttle } from './sources/http.ts';
import type { HomePrecision, Profile } from './types.ts';
import { log } from './log.ts';
import { parseCoords } from '../../../shared/rules.ts';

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
  /** 30: a house or building; 26-27: a street; 17-25: a district, postcode or village; 16: a municipality, or a city's own point; lower: wider (12: a province) */
  place_rank?: number;
  addresstype?: string;
  /** With `details`: the parts of its address (city, town, village, municipality, county…) */
  address?: Record<string, string>;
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
export async function nominatim(
  query: string, limit = 5, viewbox?: string, priority: MapPriority = 'background', details = false,
): Promise<NominatimHit[]> {
  if (!osmEnabled()) throw new Error('OpenStreetMap disattivato (NOMINATIM_ENABLED=false)');
  if (priority === 'background') await waitBackground();
  await waitAny();
  const params = new URLSearchParams({ format: 'jsonv2', limit: String(limit), countrycodes: 'it', q: query });
  if (viewbox) {
    params.set('viewbox', viewbox);
    params.set('bounded', '1');
  }
  // The parts of each hit's address, from the same answer: which town it is in (company.ts)
  if (details) params.set('addressdetails', '1');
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

/** How closely a Nominatim hit places an address: the house, only its street, or a wider area */
export function precisionOf(hit: Pick<NominatimHit, 'place_rank' | 'addresstype'>): HomePrecision {
  if (hit.addresstype === 'road') return 'street';
  const rank = hit.place_rank ?? 0;
  return rank >= 28 ? 'house' : rank >= 26 ? 'street' : 'area';
}

/**
 * The place a text names, on the map. The name of most chief towns, alone or with the region, finds the province first,
 * whose middle is up to 85 km away («Livorno»), and «Trapani» a municipality whose middle is 21: so it is the town of
 * that name, when it is among the answers. The words «Provincia di» after a town are left out: the map doesn't have them
 * for every province, and «Trapani, Provincia di Trapani», as Adzuna writes it, would be a street in Turin. For the same
 * reason a province alone that it doesn't find is its chief town
 */
async function findPlace(text: string, priority: MapPriority): Promise<NominatimHit | undefined> {
  const hits = await nominatim(text.replace(/,\s*provincia d(i|el)\s*/i, ', '), 10, undefined, priority);
  const first = hits[0];
  const named = text.replace(/^provincia d(i|el)\s*/i, '');
  if (named !== text && (!first || first.place_rank! > 16)) return findPlace(named, priority);
  // A village, a street or a building that comes first is what the text names
  const towns = first?.place_rank && first.place_rank <= 16 ? hits.filter((h) => h.place_rank === 16 && h.name === first.name) : [];
  return towns.find((h) => h.category === 'place') ?? towns[0] ?? first;
}

/** The home address (asked for once, when it is set). Null when not found; throws when the service is down. */
export async function geocodeAddress(address: string): Promise<(Coords & { found: string; precision: HomePrecision }) | null> {
  const hit = await findPlace(address, 'user');
  const coords = coordsOf(hit);
  // "Via Roma, Centro, Milano, Lombardia, 20121, Italia" without the country
  return coords && hit ? { ...coords, found: hit.display_name.replace(/,\s*Italia$/, ''), precision: precisionOf(hit) } : null;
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
    let coords = coordsOf(await findPlace(location.replace(/[()]/g, ' '), priority));
    if (!coords && town && town !== location.trim()) coords = coordsOf(await findPlace(town, priority));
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

// ---- the profile's home ----------------------------------------------------

const HOME_NOT_FOUND = 'Indirizzo non trovato: controlla via e numero civico';
export const MAPS_DOWN = 'Servizio mappe non raggiungibile: riprovo più tardi';

/**
 * Give the profile's home its coordinates: the ones already known for the same address,
 * else one lookup of the address (the only time it leaves this machine). Returns a warning
 * for the UI when the address can't be placed. The same address saved again (with other
 * changes, or by a change that saves at once) is not looked up again, placed or not: an
 * address the lookup couldn't place is tried again only at startup (`initDistances`).
 */
export async function locateHome(profile: Profile, before: Profile | undefined): Promise<string | undefined> {
  const home = profile.home;
  if (!home) return undefined;
  delete home.lat;
  delete home.lon;
  delete home.found;
  delete home.precision;
  delete home.pinned;
  const known = before?.home;
  if (known?.address === home.address) {
    if (known.lat !== undefined && known.lon !== undefined) {
      home.lat = known.lat;
      home.lon = known.lon;
      if (known.found) home.found = known.found;
      if (known.precision) home.precision = known.precision;
      if (known.pinned) home.pinned = true;
    }
    return undefined;
  }
  // Coordinates typed as the address are the point itself: never sent to OpenStreetMap
  const typed = parseCoords(home.address);
  if (typeof typed !== 'string') {
    pinHome(profile, typed);
    return undefined;
  }
  try {
    const place = await geocodeAddress(home.address);
    if (!place) return HOME_NOT_FOUND;
    home.lat = place.lat;
    home.lon = place.lon;
    home.found = place.found;
    home.precision = place.precision;
    return undefined;
  } catch (err) {
    log('[geo] home:', err instanceof Error ? err.message : err);
    return MAPS_DOWN;
  }
}

/**
 * The person placed their home's point themselves (their phone's position, or coordinates they pasted): it replaces
 * what the lookup found, and nothing is looked up. Without an address the coordinates stand for it, and follow the
 * point when it moves. Returns how many metres the point moved (null: there was none).
 */
export function pinHome(profile: Profile, at: Coords, address = profile.home?.address): number | null {
  const was = homeCoords(profile);
  const home = (profile.home ??= { address: '' });
  home.address = address && typeof parseCoords(address) === 'string' ? address : `${at.lat.toFixed(5)}, ${at.lon.toFixed(5)}`;
  home.lat = at.lat;
  home.lon = at.lon;
  home.pinned = true;
  delete home.found;
  delete home.precision;
  return was ? Math.round(haversineKm(was, at) * 1000) : null;
}
