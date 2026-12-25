import type { AreaPlaces, NearPlace } from '../../../shared/types.ts';
import { config, USER_AGENT } from './config.ts';
import { getAreaPlaces, normalize, saveAreaPlaces } from './db.ts';
import { haversineKm, osmEnabled, placeCoords, type Coords } from './geo.ts';
import type { PlacePoint } from './text.ts';
import { log } from './log.ts';

// Districts and nearby towns of a profile's town, from OpenStreetMap (Overpass), offered as
// one-tap zones in the profile. Only the town's name and centre are sent out, never the home:
// the distance of each zone from home is worked out here, when the profile has a home position.
// One query per town every CACHE_DAYS; a failed query isn't cached (tried again next time).
// OSM tags neighbourhoods generously (farmsteads, residential compounds), so each district says
// whether it looks well known (Wikidata/Wikipedia link, 1000+ inhabitants, or tagged suburb/quarter):
// the UI shows those first and the rest on request. (An LLM review was tried: a 9B model dropped real
// districts and invented others, so the signal stays objective.)

const OVERPASS = config.osm.overpassUrls;
const CACHE_DAYS = 90;
/** Districts only this close to the centre: further out the tags mostly name farmsteads */
const DISTRICT_KM = 8;
const MAX_DISTRICTS = 40;
const MAX_TOWNS = 60;


/** A zone as cached: with its position, to measure it from each profile's home */
interface CachedPlace extends NearPlace {
  lat: number;
  lon: number;
}
interface CachedAreas extends AreaPlaces {
  districts: CachedPlace[];
  towns: CachedPlace[];
}

interface OverpassNode {
  lat: number;
  lon: number;
  tags?: Record<string, string>;
}

async function overpass(query: string): Promise<OverpassNode[]> {
  let last: unknown;
  for (const url of OVERPASS) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'User-Agent': USER_AGENT,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ data: query }),
        signal: AbortSignal.timeout(45_000),
      });
      if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
      const data = (await res.json()) as { elements?: OverpassNode[] };
      if (!Array.isArray(data.elements)) throw new Error('Overpass: unexpected answer');
      return data.elements;
    } catch (err) {
      last = err;
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

/** Looks well known: linked from Wikidata/Wikipedia, 1000+ inhabitants, or a town-level or suburb/quarter tag */
function isMajor(n: OverpassNode): boolean {
  const t = n.tags ?? {};
  return Boolean(t.wikidata || t.wikipedia) || Number(t.population) >= 1000 || /^(city|town|suburb|quarter)$/.test(t.place ?? '');
}

const roundKm = (a: Coords, b: Coords) => Math.round(haversineKm(a, b) * 10) / 10;

/** Unique names, nearest first */
function nearest(nodes: OverpassNode[], centre: Coords, skip: string, max: number): CachedPlace[] {
  const seen = new Set([normalize(skip)]);
  return nodes
    .map((n) => ({ name: n.tags?.name?.trim() ?? '', km: roundKm(centre, n), major: isMajor(n), lat: n.lat, lon: n.lon }))
    .filter((p) => p.name)
    .sort((a, b) => a.km - b.km)
    .filter((p) => {
      const key = normalize(p.name);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, max);
}

/** The zones measured from home (nearest first) when there is one, else from the town centre */
function measured(a: CachedAreas, home: Coords | null): AreaPlaces {
  const view = (list: CachedPlace[]): NearPlace[] => list
    .map(({ lat, lon, ...p }) => (home ? { ...p, km: roundKm(home, { lat, lon }) } : p))
    .sort((x, y) => x.km - y.km);
  return { town: a.town, districts: view(a.districts), towns: view(a.towns), from: home ? 'home' : 'centre', ...(a.note && { note: a.note }) };
}

const inFlight = new Map<string, Promise<CachedAreas>>();

/** The zones of a town from the cache, else looked up when `lookups` (undefined when neither) */
async function zones(town: string, radiusKm: number, lookups = true): Promise<CachedAreas | undefined> {
  const radius = Math.max(2, Math.min(50, Math.round(radiusKm)));
  // v3: with each zone's position (v2 added the "major" flag)
  const key = `v3|${normalize(town)}|${radius}`;
  const cached = getAreaPlaces(key);
  if (cached && (!lookups || Date.now() - Date.parse(cached.checked_at) < CACHE_DAYS * 86_400_000)) {
    return JSON.parse(cached.data) as CachedAreas;
  }
  if (!lookups) return undefined;
  let pending = inFlight.get(key);
  if (!pending) {
    pending = lookup(town, radius, key).finally(() => inFlight.delete(key));
    inFlight.set(key, pending);
  }
  return pending;
}

export async function areaPlaces(town: string, radiusKm: number, home: Coords | null): Promise<AreaPlaces> {
  return measured((await zones(town, radiusKm))!, home);
}

/**
 * The districts and towns around a profile's town with their positions, for the place a posting names
 * (workplace.ts): from the cache, looked up only with `lookups`; none when neither
 */
export async function placesAround(town: string, radiusKm: number, lookups: boolean): Promise<PlacePoint[]> {
  const a = await zones(town, radiusKm, lookups);
  return a ? [...a.districts, ...a.towns].map(({ name, lat, lon }) => ({ name, lat, lon })) : [];
}

async function lookup(town: string, radius: number, key: string): Promise<CachedAreas> {
  const empty = (note: string): CachedAreas => ({ town, districts: [], towns: [], note });
  // The town's centre may still be kept from when the maps were on
  if (!osmEnabled()) return empty('Le mappe sono spente (NOMINATIM_ENABLED=false): scrivi le zone a mano.');
  const centre = await placeCoords(town);
  if (!centre) return empty(`Non trovo "${town}" su OpenStreetMap.`);
  const at = `${centre.lat.toFixed(5)},${centre.lon.toFixed(5)}`;
  const districtKm = Math.min(DISTRICT_KM, radius);
  const query = '[out:json][timeout:25];('
    + `node(around:${districtKm * 1000},${at})["place"~"^(suburb|quarter|neighbourhood)$"]["name"];`
    + `node(around:${radius * 1000},${at})["place"~"^(city|town|village)$"]["name"];`
    + ');out;';
  try {
    const nodes = await overpass(query);
    const isDistrict = (n: OverpassNode) => /^(suburb|quarter|neighbourhood)$/.test(n.tags?.place ?? '');
    const result: CachedAreas = {
      town,
      districts: nearest(nodes.filter(isDistrict), centre, town, MAX_DISTRICTS),
      towns: nearest(nodes.filter((n) => !isDistrict(n)), centre, town, MAX_TOWNS),
    };
    saveAreaPlaces(key, result);
    return result;
  } catch (err) {
    log('[areas]', err instanceof Error ? err.message : err);
    return empty('OpenStreetMap non risponde ora: riprova più tardi.');
  }
}

/** Districts and villages of the job's own town: this close to its centre */
export const JOB_TOWN_KM = 4;

/** The cache key of the places around a job's town centre (rounded: about 100 m) */
export const nearKey = (centre: Coords) => `near|v1|${centre.lat.toFixed(3)},${centre.lon.toFixed(3)}`;

/**
 * The districts and villages around the centre of a job's town, for the place a posting names when that town isn't
 * the profile's own (placesAround knows the districts of the profile's town only, #110). From the cache; looked up
 * on Overpass only with `lookups` (the centre's position goes out, never the home's). Undefined: not looked up yet,
 * or the lookup failed (not cached: tried again later).
 */
export async function placesNear(centre: Coords, ownTown: string, lookups: boolean): Promise<PlacePoint[] | undefined> {
  const key = nearKey(centre);
  const cached = getAreaPlaces(key);
  if (cached && (!lookups || Date.now() - Date.parse(cached.checked_at) < CACHE_DAYS * 86_400_000)) {
    return JSON.parse(cached.data) as PlacePoint[];
  }
  if (!lookups || !osmEnabled()) return undefined;
  const at = `${centre.lat.toFixed(5)},${centre.lon.toFixed(5)}`;
  const query = '[out:json][timeout:25];'
    + `node(around:${JOB_TOWN_KM * 1000},${at})["place"~"^(suburb|quarter|neighbourhood|village)$"]["name"];out;`;
  try {
    const places = nearest(await overpass(query), centre, ownTown, MAX_DISTRICTS).map(({ name, lat, lon }) => ({ name, lat, lon }));
    saveAreaPlaces(key, places);
    return places;
  } catch (err) {
    log('[areas] near a job town:', err instanceof Error ? err.message : err);
    return undefined;
  }
}
