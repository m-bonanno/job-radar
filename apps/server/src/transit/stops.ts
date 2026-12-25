import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { config, VERSION } from '../config.ts';
import { haversineKm, nominatim, osmEnabled, type Coords } from '../geo.ts';

/** Area of the Perugia urban and suburban bus network (the timetables this importer reads) */
const PERUGIA_VIEWBOX = '12.20,43.25,12.55,42.95';
import { askJson, llmHealthy } from '../scorer.ts';
import { compareNames, searchVariants } from './names.ts';
import type { Trip } from './parse.ts';

// Where each timetable stop is, from open data, in this order:
// 1. data/transit/stop-overrides.json ({ "STOP NAME": [lat, lon] }), written by hand: always wins;
// 2. an OpenStreetMap bus stop with a matching name (abbreviations expanded); several stops with
//    that name far apart (both ends of a long road) are told apart by the neighbouring stops of the
//    same trips (consecutive stops are a few minutes, so at most a couple of km, apart);
// 3. the local LLM picks among OSM bus stops with similar names, checked against the neighbours;
// 4. a Nominatim search of the spelled-out name (a street or a village: approximate);
// 5. a point between the neighbouring stops on the same trips, by time (approximate).
// Only stop names and the area's bus stops are sent out (Overpass, Nominatim); nothing personal.

export const TRANSIT_DIR = resolve(config.dataDir, 'transit');
const OSM_CACHE = resolve(TRANSIT_DIR, 'osm-stops.json');
const GEOCODE_CACHE = resolve(TRANSIT_DIR, 'stop-geocode-cache.json');
const LLM_CACHE = resolve(TRANSIT_DIR, 'stop-llm-cache.json');
export const OVERRIDES = resolve(TRANSIT_DIR, 'stop-overrides.json');

export type StopSource = 'override' | 'osm' | 'llm' | 'nominatim' | 'interpolated' | 'gtfs';

export interface StopLocation {
  lat: number;
  lon: number;
  source: StopSource;
  /** The position may be off by a few hundred metres (street or village centre, interpolated, unchecked) */
  approximate: boolean;
  /** What it was matched to (OSM stop name, geocoder result) */
  matched?: string;
  /** Too far from the neighbouring stops for the bus times: probably wrong */
  suspect?: boolean;
}

export interface StopsFile {
  generatedAt: string;
  stops: Record<string, StopLocation>;
  unresolved: string[];
}

interface OsmStop extends Coords {
  name: string;
}

const OVERPASS = 'https://overpass-api.de/api/interpreter';
const BBOX = '42.95,12.20,43.25,12.55';

async function osmStops(log: (...a: unknown[]) => void): Promise<OsmStop[]> {
  if (!existsSync(OSM_CACHE)) {
    if (!osmEnabled()) return [];
    log('Overpass: downloading the bus stops of the Perugia area (once)…');
    const query = `[out:json][timeout:120];(node["highway"="bus_stop"](${BBOX});`
      + `node["public_transport"="platform"](${BBOX});way["public_transport"="platform"](${BBOX}););out center tags;`;
    const res = await fetch(OVERPASS, {
      method: 'POST',
      headers: { 'User-Agent': `job-radar/${VERSION} (+https://github.com/m-bonanno/job-radar)`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ data: query }),
      signal: AbortSignal.timeout(180_000),
    });
    if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
    writeFileSync(OSM_CACHE, await res.text());
  }
  const data = JSON.parse(readFileSync(OSM_CACHE, 'utf8')) as {
    elements: { lat?: number; lon?: number; center?: Coords; tags?: Record<string, string> }[];
  };
  return data.elements.flatMap((e) => {
    const name = e.tags?.name;
    const lat = e.lat ?? e.center?.lat;
    const lon = e.lon ?? e.center?.lon;
    return name && lat !== undefined && lon !== undefined ? [{ name, lat, lon }] : [];
  });
}

const readJson = <T>(path: string, fallback: T): T => (existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as T) : fallback);

/** How far apart two stops `minutes` apart on a bus can plausibly be, km */
const allowedKm = (minutes: number) => 0.5 + 0.75 * Math.max(minutes, 0.5);

interface Cluster extends Coords {
  names: string[];
  size: number;
}

/** Group points less than 300 m apart (the two sides of a road, a few poles of one stop) */
function cluster(points: OsmStop[]): Cluster[] {
  const clusters: (Cluster & { members: OsmStop[] })[] = [];
  for (const p of points) {
    const c = clusters.find((c) => c.members.some((m) => haversineKm(m, p) < 0.3));
    if (c) c.members.push(p);
    else clusters.push({ lat: 0, lon: 0, names: [], size: 0, members: [p] });
  }
  return clusters.map((c) => ({
    lat: c.members.reduce((s, m) => s + m.lat, 0) / c.members.length,
    lon: c.members.reduce((s, m) => s + m.lon, 0) / c.members.length,
    names: [...new Set(c.members.map((m) => m.name))],
    size: c.members.length,
  }));
}

export interface StopReport {
  total: number;
  bySource: Record<StopSource | 'unresolved', number>;
  suspect: string[];
  lines: string[];
}

/**
 * Locate every stop used by `trips`. Returns the positions and a report; caches the network
 * lookups under data/transit/ so a second import doesn't repeat them.
 */
export async function locateStops(trips: Trip[], log: (...a: unknown[]) => void): Promise<{ file: StopsFile; report: StopReport }> {
  const osm = await osmStops(log);
  const osmNames = [...new Set(osm.map((s) => s.name))];
  const lines: string[] = [];

  // Neighbours: stop -> other stop -> fewest minutes between them on a trip
  const neighbours = new Map<string, Map<string, number>>();
  const linesOf = new Map<string, Set<string>>();
  for (const t of trips) {
    t.stops.forEach((s, i) => {
      if (!linesOf.has(s.stop)) linesOf.set(s.stop, new Set());
      linesOf.get(s.stop)!.add(t.line);
      const next = t.stops[i + 1];
      if (!next || next.stop === s.stop) return;
      const dt = next.time - s.time;
      for (const [a, b] of [[s.stop, next.stop], [next.stop, s.stop]] as const) {
        if (!neighbours.has(a)) neighbours.set(a, new Map());
        const m = neighbours.get(a)!;
        m.set(b, Math.min(m.get(b) ?? Infinity, dt));
      }
    });
  }
  const names = [...linesOf.keys()].sort();
  const located = new Map<string, StopLocation>();

  /** Cost of putting `name` at `p`: km beyond what the bus times allow, to the neighbours already placed */
  const cost = (name: string, p: Coords): { excess: number; known: number; spread: number } => {
    let excess = 0;
    let known = 0;
    let spread = 0;
    for (const [other, dt] of neighbours.get(name) ?? []) {
      const at = located.get(other);
      if (!at || at.source === 'interpolated') continue;
      known++;
      const d = haversineKm(p, at);
      excess += Math.max(0, d - allowedKm(dt));
      spread += d;
    }
    return { excess, known, spread };
  };

  // 1. Overrides
  const overrides = readJson<Record<string, [number, number]>>(OVERRIDES, {});
  for (const [name, [lat, lon]] of Object.entries(overrides)) {
    located.set(name, { lat, lon, source: 'override', approximate: false, matched: 'stop-overrides.json' });
  }

  // 2. OSM stops by name
  const candidates = new Map<string, Cluster[]>();
  for (const name of names) {
    if (located.has(name)) continue;
    const scored = osmNames.map((o) => ({ o, m: compareNames(name, o) })).filter((x) => x.m.full && x.m.wholeMatched > 0);
    if (!scored.length) continue;
    const best = Math.max(...scored.map((x) => x.m.score));
    const keep = new Set(scored.filter((x) => x.m.score >= best - 0.25).map((x) => x.o));
    candidates.set(name, cluster(osm.filter((s) => keep.has(s.name))));
  }

  /** Place the stops with several candidate places, using the neighbours placed so far */
  const settle = (source: StopSource, pending: Map<string, Cluster[]>, final: boolean): void => {
    // A guess (LLM) must be confirmed by the neighbouring stops: placed, and close enough
    const strict = source === 'llm';
    const maxExcess = strict ? 0.5 : 1;
    for (let round = 0; round < 8; round++) {
      let progress = false;
      for (const [name, clusters] of pending) {
        if (located.has(name)) {
          pending.delete(name);
          continue;
        }
        if (clusters.length === 1) {
          const c = clusters[0]!;
          const k = cost(name, c);
          if (strict && k.known === 0) {
            if (final) {
              lines.push(`  ${name}: scelta dell'LLM "${c.names.join('" / "')}" non verificabile (nessuna fermata vicina nota): scartata`);
              pending.delete(name);
            }
            continue;
          }
          // A single place, but too far from the neighbours: rejected (left for the next steps)
          if (k.known > 0 && k.excess > maxExcess) {
            if (final) {
              lines.push(`  ${name}: "${c.names.join('" / "')}" scartata, ${k.excess.toFixed(1)} km oltre il plausibile dalle fermate vicine`);
              pending.delete(name);
            }
            continue;
          }
          located.set(name, { lat: c.lat, lon: c.lon, source, approximate: source !== 'osm' && k.known === 0, matched: c.names.join(' / ') });
          pending.delete(name);
          progress = true;
          continue;
        }
        const ranked = clusters.map((c) => ({ c, k: cost(name, c) })).sort((a, b) => a.k.excess - b.k.excess || a.k.spread - b.k.spread);
        const [first, second] = ranked;
        if (!first || first.k.known === 0) continue;
        // Clearly better than the next one: at least 300 m less out of place, or 1 km nearer
        const clear = !second || second.k.excess - first.k.excess > 0.3
          || (first.k.excess === 0 && second.k.excess === 0 && second.k.spread - first.k.spread > first.k.known * 1);
        if (!clear && !final) continue;
        if (first.k.excess > maxExcess) {
          if (final) {
            lines.push(`  ${name}: nessuna delle ${clusters.length} fermate "${first.c.names[0]}" è compatibile con le fermate vicine`);
            pending.delete(name);
          }
          continue;
        }
        located.set(name, {
          lat: first.c.lat, lon: first.c.lon, source,
          approximate: !clear,
          matched: `${first.c.names.join(' / ')}${clusters.length > 1 ? ` (1 di ${clusters.length} posti con questo nome)` : ''}`,
        });
        if (!clear) lines.push(`  ${name}: scelta incerta tra ${clusters.length} posti "${first.c.names[0]}"`);
        pending.delete(name);
        progress = true;
      }
      if (!progress) break;
    }
  };

  // Unique places first, then the rest as the neighbours get placed
  const choices = new Map([...candidates].filter(([, c]) => c.length > 1));
  settle('osm', candidates, false);
  settle('osm', candidates, true);

  // 3. The LLM picks among similar OSM names
  const llmCache = readJson<Record<string, string>>(LLM_CACHE, {});
  const llmUp = await llmHealthy();
  if (!llmUp) lines.push('  LLM non raggiungibile: passo saltato');
  const llmPending = new Map<string, Cluster[]>();
  for (const name of names) {
    if (located.has(name) || !llmUp) continue;
    const similar = osmNames
      .map((o) => ({ o, m: compareNames(name, o) }))
      // Only names sharing a distinctive word: the LLM chooses, it doesn't invent links
      .filter((x) => x.m.distinctive > 0)
      .sort((a, b) => b.m.score - a.m.score)
      .slice(0, 8)
      .map((x) => x.o)
      .sort();
    if (!similar.length) continue;
    const key = `${name}|${similar.join('|')}`;
    let pick = llmCache[key];
    if (pick === undefined) {
      const near = [...(neighbours.get(name) ?? new Map()).keys()].slice(0, 6);
      const ids = similar.map((_, i) => `c${i + 1}`);
      const answer = await askJson<{ pick: string }>(
        'You match bus stop names of the Perugia (Italy) urban bus timetable, written in abbreviated capitals '
        + '(V. = Via/Viale, P. = Piazza/Ponte/Porta, S. = San/Santa, STR. = Strada, BV. = Bivio, MM = Minimetrò, '
        + 'CVA/CAP. = terminus), to OpenStreetMap bus stop names. Pick the candidate that names the same place. '
        + 'Answer "none" unless the names clearly refer to the same street or place: a shared common word is not enough. '
        + 'Never guess from memory.',
        `Timetable stop: ${name}\nLines: ${[...linesOf.get(name)!].join(', ')}\nNext to these stops on the same trips: ${near.join(', ')}\n`
        + `Candidates:\n${similar.map((o, i) => `${ids[i]}: ${o}`).join('\n')}\n\nReply as {"pick": "<id or none>"}.`,
        'stop_match',
        { type: 'object', properties: { pick: { type: 'string', enum: [...ids, 'none'] } }, required: ['pick'] },
      ).catch((err: unknown) => {
        lines.push(`  ${name}: LLM in errore (${err instanceof Error ? err.message : err})`);
        return undefined;
      });
      if (!answer) continue;
      const i = ids.indexOf(answer.pick);
      pick = i >= 0 ? similar[i]! : '';
      llmCache[key] = pick;
      writeFileSync(LLM_CACHE, JSON.stringify(llmCache, null, 1));
    }
    if (pick) llmPending.set(name, cluster(osm.filter((s) => s.name === pick)));
  }
  settle('llm', llmPending, false);
  settle('llm', llmPending, true);
  settle('osm', candidates, true);

  // 4. Nominatim: the spelled-out name in the Perugia area
  const geoCache = readJson<Record<string, { name?: string; display: string; lat: number; lon: number; category?: string; type?: string }[]>>(GEOCODE_CACHE, {});
  const geoPending = new Map<string, Cluster[]>();
  const kinds = new Map<string, string>();
  for (const name of names) {
    if (located.has(name)) continue;
    const found: OsmStop[] = [];
    for (const q of searchVariants(name, 5)) {
      if (!(q in geoCache)) {
        try {
          geoCache[q] = (await nominatim(q, 3, PERUGIA_VIEWBOX, 'user')).map((h) => ({
            name: h.name, display: h.display_name, lat: Number(h.lat), lon: Number(h.lon), category: h.category, type: h.type,
          }));
          writeFileSync(GEOCODE_CACHE, JSON.stringify(geoCache, null, 1));
        } catch (err) {
          lines.push(`  ${name}: Nominatim in errore per "${q}" (${err instanceof Error ? err.message : err})`);
          continue;
        }
      }
      for (const h of geoCache[q]!) {
        // The result must carry the words of the stop name (not a fuzzy hit on something else)
        const m = compareNames(name, h.name ?? h.display.split(',')[0]!);
        if (!m.full && m.distinctive === 0) continue;
        const label = h.display.split(',').slice(0, 3).join(',');
        found.push({ name: label, lat: h.lat, lon: h.lon });
        kinds.set(label, `${h.category}/${h.type}`);
      }
    }
    if (found.length) geoPending.set(name, cluster(found));
  }
  settle('nominatim', geoPending, false);
  settle('nominatim', geoPending, true);
  for (const [name, loc] of located) {
    if (loc.source !== 'nominatim') continue;
    // A street or a village: the stop is somewhere there
    const kind = kinds.get(loc.matched?.split(' / ')[0]?.replace(/ \(1 di.*$/, '') ?? '');
    loc.approximate = kind !== 'highway/bus_stop';
  }

  // Second look at the names found in several places, now that (almost) every neighbour is placed
  for (const [name, clusters] of choices) {
    const loc = located.get(name);
    if (!loc || loc.source !== 'osm') continue;
    located.delete(name);
    const ranked = clusters.map((c) => ({ c, k: cost(name, c) })).sort((a, b) => a.k.excess - b.k.excess || a.k.spread - b.k.spread);
    const now = ranked.find((r) => r.c.lat === loc.lat && r.c.lon === loc.lon);
    const best = ranked[0]!;
    if (now && best !== now && now.k.excess - best.k.excess > 0.3) {
      lines.push(`  ${name}: spostata su un altro posto "${best.c.names[0]}" (più coerente con le fermate vicine)`);
      located.set(name, { ...loc, lat: best.c.lat, lon: best.c.lon });
    } else {
      located.set(name, loc);
    }
  }

  // 5. Between the neighbours on the same trips, by time
  for (let round = 0; round < 3; round++) {
    for (const name of names) {
      if (located.has(name)) continue;
      const guesses: Coords[] = [];
      for (const t of trips) {
        const i = t.stops.findIndex((s) => s.stop === name);
        if (i < 0) continue;
        let a = i - 1;
        while (a >= 0 && !located.has(t.stops[a]!.stop)) a--;
        let b = i + 1;
        while (b < t.stops.length && !located.has(t.stops[b]!.stop)) b++;
        if (a < 0 || b >= t.stops.length) continue;
        const A = located.get(t.stops[a]!.stop)!;
        const B = located.get(t.stops[b]!.stop)!;
        const span = t.stops[b]!.time - t.stops[a]!.time;
        const f = span > 0 ? (t.stops[i]!.time - t.stops[a]!.time) / span : 0.5;
        guesses.push({ lat: A.lat + (B.lat - A.lat) * f, lon: A.lon + (B.lon - A.lon) * f });
      }
      if (!guesses.length) continue;
      located.set(name, {
        lat: guesses.reduce((s, g) => s + g.lat, 0) / guesses.length,
        lon: guesses.reduce((s, g) => s + g.lon, 0) / guesses.length,
        source: 'interpolated',
        approximate: true,
      });
    }
  }

  // Check: every pair of consecutive stops must be reachable in the bus time
  const bad = new Map<string, number>();
  const pairs = new Map<string, number>();
  for (const [a, m] of neighbours) {
    for (const [b, dt] of m) {
      const A = located.get(a);
      const B = located.get(b);
      if (!A || !B) continue;
      pairs.set(a, (pairs.get(a) ?? 0) + 1);
      if (haversineKm(A, B) > allowedKm(dt) + 0.5) bad.set(a, (bad.get(a) ?? 0) + 1);
    }
  }
  const suspect: string[] = [];
  for (const [name, n] of bad) {
    // Out of place with most of its neighbours: this stop is the wrong one, not they
    if (n >= Math.max(1, Math.ceil(pairs.get(name)! / 2))) {
      const loc = located.get(name)!;
      loc.suspect = true;
      loc.approximate = true;
      suspect.push(`${name} (${loc.source}${loc.matched ? `: ${loc.matched}` : ''}; incompatibile con ${n} fermate vicine su ${pairs.get(name)})`);
    }
  }

  const stops: Record<string, StopLocation> = {};
  for (const name of names) {
    const loc = located.get(name);
    if (loc) stops[name] = { ...loc, lat: Math.round(loc.lat * 1e6) / 1e6, lon: Math.round(loc.lon * 1e6) / 1e6 };
  }
  const unresolved = names.filter((n) => !located.has(n));
  const bySource = { override: 0, osm: 0, llm: 0, nominatim: 0, interpolated: 0, gtfs: 0, unresolved: unresolved.length };
  for (const loc of Object.values(stops)) bySource[loc.source]++;
  return {
    file: { generatedAt: new Date().toISOString(), stops, unresolved },
    report: { total: names.length, bySource, suspect, lines },
  };
}
