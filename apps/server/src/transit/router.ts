import type { BusLeg, Itinerary, Leg, TransitDay, WalkLeg } from '../../../../shared/types.ts';
import { haversineKm, type Coords } from '../geo.ts';
import { fmt, type ServiceDay, type Trip } from './parse.ts';
import type { Network } from './timetable.ts';

// Bus itineraries computed here, on this machine (the home position never leaves it):
// a round-based Connection Scan over the trips that run on the chosen day. Round k allows
// k buses (so k-1 changes); walking: from the start to stops within 1.2 km, between stops
// within 400 m to change, from stops to the destination within 1.2 km (straight line × 1.3
// at 4.5 km/h). Every boarding leaves 2 minutes to be at the stop.
// "Arrive by" runs the same scan backwards in time on the reversed connections.
// The times of the result are read again from the trips themselves, so they are the timetable's
// (gtfs.ts estimates the ones a feed doesn't give).

export const WALK_KMH = 4.5;
export const DETOUR = 1.3;
export const ACCESS_KM = 1.2;
export const TRANSFER_KM = 0.4;
/** Minutes to be at a stop before the bus leaves (also to change bus) */
export const BUFFER = 2;
/** Arrive this many minutes before the start of work */
export const EARLY = 5;
const MAX_BUSES = 3;
/** Walking all the way is offered up to this many km of road */
const WALK_ALL_KM = 2;
/** Second search with walks up to this (km), so that a slightly later arrival with much less walking is offered */
const SHORT_WALK_KM = 0.6;
/** A change "costs" this many minutes when choosing the recommended itinerary */
const CHANGE_COST = 15;

/** Days a trip must run on to be offered for a day of the user's choice */
const NEEDS: Record<TransitDay, ServiceDay[]> = {
  'weekday-school': ['S1', 'S2', 'S3', 'S4', 'S5'],
  'weekday-holiday': ['N1', 'N2', 'N3', 'N4', 'N5'],
  saturday: ['S6'],
  sunday: ['H'],
};


export const walkKm = (a: Coords, b: Coords) => haversineKm(a, b) * DETOUR;
export const walkMinutes = (km: number) => Math.max(1, Math.ceil((km / WALK_KMH) * 60));

interface Conn {
  trip: number;
  from: number;
  to: number;
  dep: number;
  arr: number;
  /** Index of from/to in the trip's stop list */
  fromIdx: number;
  toIdx: number;
  /** Nobody gets on at from / off at to */
  noOn?: boolean;
  noOff?: boolean;
}

interface Graph {
  trips: Trip[];
  names: string[];
  coords: (Coords | null)[];
  approximate: boolean[];
  forward: Conn[];
  backward: Conn[];
  foot: { to: number; min: number }[][];
  /** Trips of that kind of day that aren't there: over by the date, or still to start */
  leftOut: boolean;
}

const graphs = new Map<string, Graph>();

function graph(net: Network, { day, date, exact }: RouteQuery): Graph {
  const key = `${net.version}|${day}|${date}|${exact ?? false}`;
  const hit = graphs.get(key);
  if (hit) return hit;
  const ofDay = net.trips.filter((t) => NEEDS[day].every((d) => t.days.includes(d)));
  const trips = ofDay.filter((t) => (!t.validUntil || t.validUntil >= date) && (!exact || !t.validFrom || t.validFrom <= date));
  const names: string[] = [];
  const id = new Map<string, number>();
  const idOf = (n: string) => {
    let i = id.get(n);
    if (i === undefined) {
      i = names.length;
      names.push(n);
      id.set(n, i);
    }
    return i;
  };
  const forward: Conn[] = [];
  trips.forEach((t, ti) => {
    for (let i = 0; i + 1 < t.stops.length; i++) {
      const a = t.stops[i]!;
      const b = t.stops[i + 1]!;
      forward.push({ trip: ti, from: idOf(a.stop), to: idOf(b.stop), dep: a.time, arr: b.time, fromIdx: i, toIdx: i + 1, noOn: a.noOn, noOff: b.noOff });
    }
  });
  forward.sort((a, b) => a.dep - b.dep || a.arr - b.arr);
  const backward = forward
    .map((c) => ({ trip: c.trip, from: c.to, to: c.from, dep: -c.arr, arr: -c.dep, fromIdx: c.toIdx, toIdx: c.fromIdx, noOn: c.noOff, noOff: c.noOn }))
    .sort((a, b) => a.dep - b.dep || a.arr - b.arr);
  const coords = names.map((n) => (net.stops[n] ? { lat: net.stops[n].lat, lon: net.stops[n].lon } : null));
  const approximate = names.map((n) => net.stops[n]?.approximate ?? true);
  const foot = names.map((_, i) => {
    const a = coords[i];
    if (!a) return [];
    const out: { to: number; min: number }[] = [];
    coords.forEach((b, j) => {
      if (j !== i && b && haversineKm(a, b) <= TRANSFER_KM) out.push({ to: j, min: walkMinutes(walkKm(a, b)) });
    });
    return out;
  });
  const g = { trips, names, coords, approximate, forward, backward, foot, leftOut: trips.length < ofDay.length };
  graphs.clear(); // one day at a time is plenty
  graphs.set(key, g);
  return g;
}

type Ptr =
  | { kind: 'bus'; trip: number; boardIdx: number; alightIdx: number; boardStop: number }
  | { kind: 'walk'; from: number; minutes: number }
  | { kind: 'start' };

interface Scan {
  arr: Float64Array[];
  ptr: Map<number, Ptr>[];
  /** Reached with at least one bus */
  bus: Uint8Array[];
}

/** Earliest arrival at every stop with up to `rounds` buses, from the given start times */
function scan(g: Graph, conns: Conn[], start: Map<number, number>, rounds: number): Scan {
  const n = g.names.length;
  const arr0 = new Float64Array(n).fill(Infinity);
  const ptr0 = new Map<number, Ptr>();
  for (const [s, t] of start) {
    arr0[s] = t;
    ptr0.set(s, { kind: 'start' });
  }
  const res: Scan = { arr: [arr0], ptr: [ptr0], bus: [new Uint8Array(n)] };
  for (let k = 1; k <= rounds; k++) {
    const prev = res.arr[k - 1]!;
    const cur = Float64Array.from(prev);
    const bus = Uint8Array.from(res.bus[k - 1]!);
    const ptr = new Map<number, Ptr>();
    const boarded = new Map<number, { idx: number; stop: number }>();
    for (const c of conns) {
      let b = boarded.get(c.trip);
      if (!b && !c.noOn && prev[c.from]! + BUFFER <= c.dep) {
        b = { idx: c.fromIdx, stop: c.from };
        boarded.set(c.trip, b);
      }
      if (!b || c.noOff || c.arr >= cur[c.to]!) continue;
      cur[c.to] = c.arr;
      bus[c.to] = 1;
      ptr.set(c.to, { kind: 'bus', trip: c.trip, boardIdx: b.idx, alightIdx: c.toIdx, boardStop: b.stop });
      for (const f of g.foot[c.to]!) {
        const t = c.arr + f.min;
        if (t < cur[f.to]!) {
          cur[f.to] = t;
          bus[f.to] = 1;
          ptr.set(f.to, { kind: 'walk', from: c.to, minutes: f.min });
        }
      }
    }
    res.arr.push(cur);
    res.ptr.push(ptr);
    res.bus.push(bus);
  }
  return res;
}

type Step = { kind: 'bus'; trip: number; fromIdx: number; toIdx: number } | { kind: 'walk'; from: number; to: number };

/** Reached in round `k` straight off a bus (not by walking from another stop afterwards) */
function offBus(res: Scan, k: number, s: number): boolean {
  if (!res.bus[k]![s]) return false;
  while (k > 0 && !res.ptr[k]!.has(s)) k--;
  return res.ptr[k]!.get(s)?.kind === 'bus';
}

/** The chain of steps that reached stop `s` in round `k`, from the scan's start onwards */
function chain(res: Scan, k: number, s: number): Step[] {
  const steps: Step[] = [];
  for (let guard = 0; guard < 50; guard++) {
    while (k > 0 && !res.ptr[k]!.has(s)) k--;
    const p = res.ptr[k]!.get(s)!;
    if (p.kind === 'start') break;
    if (p.kind === 'walk') {
      steps.push({ kind: 'walk', from: p.from, to: s });
      s = p.from;
    } else {
      steps.push({ kind: 'bus', trip: p.trip, fromIdx: p.boardIdx, toIdx: p.alightIdx });
      s = p.boardStop;
      k--;
    }
  }
  return steps.reverse();
}

export interface Place extends Coords {
  label: string;
}

/** Stops within walking reach of a place, with the walking minutes */
function access(g: Graph, p: Coords, km = ACCESS_KM): Map<number, number> {
  const out = new Map<number, number>();
  g.coords.forEach((c, i) => {
    if (c && haversineKm(p, c) <= km) out.set(i, walkMinutes(walkKm(p, c)));
  });
  return out;
}

interface Plan {
  steps: Step[];
  /** Stop where the first bus is taken / the last one is left (real direction) */
  firstStop: number;
  lastStop: number;
}

/** Turn steps (real order) into an itinerary with the timetable's own times */
function build(g: Graph, from: Place, to: Place, plan: Plan): Itinerary | null {
  const legs: Leg[] = [];
  const firstWalk = walkKm(from, g.coords[plan.firstStop]!);
  const lastWalk = walkKm(g.coords[plan.lastStop]!, to);
  let lastArrival = -Infinity;
  let firstDeparture: number | undefined;
  let walkMeters = 0;
  const walk = (a: string, b: string, km: number): WalkLeg => {
    const meters = Math.round((km * 1000) / 10) * 10;
    walkMeters += meters;
    return { kind: 'walk', from: a, to: b, minutes: walkMinutes(km), meters };
  };
  legs.push(walk(from.label, g.names[plan.firstStop]!, firstWalk));
  let ready = -Infinity; // when we can be at the next stop
  for (const s of plan.steps) {
    if (s.kind === 'walk') {
      const km = walkKm(g.coords[s.from]!, g.coords[s.to]!);
      legs.push(walk(g.names[s.from]!, g.names[s.to]!, km));
      ready = lastArrival + walkMinutes(km);
      continue;
    }
    const t = g.trips[s.trip]!;
    const a = t.stops[s.fromIdx]!;
    const b = t.stops[s.toIdx]!;
    // Safety: the change must leave the buffer (the scan guarantees it; checked again)
    if (firstDeparture !== undefined && Math.max(ready, lastArrival) + BUFFER > a.time) return null;
    if (b.time < a.time) return null;
    firstDeparture ??= a.time;
    const leg: BusLeg = {
      kind: 'bus',
      mode: t.mode ?? 'bus',
      line: t.line,
      route: t.route,
      direction: t.stops.at(-1)!.stop,
      from: a.stop,
      departure: fmt(a.time),
      to: b.stop,
      arrival: fmt(b.time),
      stops: s.toIdx - s.fromIdx,
      intermediate: t.stops.slice(s.fromIdx + 1, s.toIdx).map((x) => x.stop),
      source: t.source.file === 'gtfs'
        ? (t.operator ? `orari di ${t.operator}` : 'orari GTFS')
        : `${t.source.file.startsWith('01_') ? 'orario urbano' : 'orario linee notturne'}, pag. ${t.source.page}`,
      fromApproximate: g.approximate[g.names.indexOf(a.stop)] ?? true,
      toApproximate: g.approximate[g.names.indexOf(b.stop)] ?? true,
    };
    legs.push(leg);
    lastArrival = b.time;
    ready = b.time;
  }
  if (firstDeparture === undefined) return null;
  legs.push(walk(g.names[plan.lastStop]!, to.label, lastWalk));
  const leave = firstDeparture - walkMinutes(firstWalk) - BUFFER;
  const arrive = lastArrival + walkMinutes(lastWalk);
  const it: Itinerary = {
    legs,
    leave: fmt(leave),
    arrive: fmt(arrive),
    minutes: arrive - leave,
    transfers: plan.steps.filter((s) => s.kind === 'bus').length - 1,
    walkMeters,
  };
  const buses = plan.steps.filter((x): x is Extract<Step, { kind: 'bus' }> => x.kind === 'bus');
  meta.set(it, { leave, arrive, firstTrip: buses[0]!.trip, lastTrip: buses.at(-1)!.trip });
  return it;
}

/** Minutes (not wrapped at midnight) and the trips of an itinerary, for sorting and follow-up searches */
const meta = new WeakMap<Itinerary, { leave: number; arrive: number; firstTrip: number; lastTrip: number }>();
const signature = (it: Itinerary) => it.legs.map((l) => (l.kind === 'bus' ? `${l.line}@${l.from}${l.departure}>${l.to}` : 'walk')).join('|');
const leaveMin = (it: Itinerary) => meta.get(it)!.leave;
const arriveMin = (it: Itinerary) => meta.get(it)!.arrive;

/**
 * The scan keeps the first stop where a trip can be caught and any stop where it gets there in
 * time, so among equally good results it may board far up the line or ride past the stop nearest
 * the destination. Board at the stop that lets you leave latest, get off where you arrive first.
 */
function tidyEnds(g: Graph, from: Place, to: Place, steps: Step[], time: number, mode: 'depart' | 'arrive', km: number): Step[] {
  const out = steps.map((x) => ({ ...x }));
  const first = out[0];
  const last = out.at(-1);
  if (!first || first.kind !== 'bus' || !last || last.kind !== 'bus') return out;
  const near = (stop: string, p: Coords) => {
    const c = g.coords[g.names.indexOf(stop)];
    return c && haversineKm(p, c) <= km ? walkMinutes(walkKm(p, c)) : undefined;
  };
  const t0 = g.trips[first.trip]!;
  let bestBoard = first.fromIdx;
  let bestLeave = -Infinity;
  let bestWalk = Infinity;
  for (let j = 0; j < first.toIdx; j++) {
    const w = near(t0.stops[j]!.stop, from);
    if (w === undefined || t0.stops[j]!.noOn) continue;
    const leave = t0.stops[j]!.time - w - BUFFER;
    if (mode === 'depart' && leave < time) continue;
    // Same time: the shorter walk
    if (leave > bestLeave || (leave === bestLeave && w < bestWalk)) {
      bestLeave = leave;
      bestBoard = j;
      bestWalk = w;
    }
  }
  first.fromIdx = bestBoard;
  const t1 = g.trips[last.trip]!;
  let bestAlight = last.toIdx;
  let bestArrive = Infinity;
  bestWalk = Infinity;
  for (let j = last.fromIdx + 1; j < t1.stops.length; j++) {
    const w = near(t1.stops[j]!.stop, to);
    if (w === undefined || t1.stops[j]!.noOff) continue;
    const arrive = t1.stops[j]!.time + w;
    if (mode === 'arrive' && arrive > time) continue;
    if (arrive < bestArrive || (arrive === bestArrive && w < bestWalk)) {
      bestArrive = arrive;
      bestAlight = j;
      bestWalk = w;
    }
  }
  last.toIdx = bestAlight;
  return out;
}

/** Best itinerary per number of buses (fewer changes vs better time), Pareto-filtered */
function search(g: Graph, from: Place, to: Place, time: number, mode: 'depart' | 'arrive', km = ACCESS_KM): Itinerary[] {
  const results: Itinerary[] = [];
  if (mode === 'depart') {
    const start = new Map<number, number>();
    for (const [s, m] of access(g, from, km)) start.set(s, time + m);
    const egress = access(g, to, km);
    const res = scan(g, g.forward, start, MAX_BUSES);
    for (let k = 1; k <= MAX_BUSES; k++) {
      let best: { s: number; t: number } | undefined;
      for (const [s, m] of egress) {
        if (!offBus(res, k, s)) continue;
        const t = res.arr[k]![s]! + m;
        if (t < (best?.t ?? Infinity)) best = { s, t };
      }
      if (!best) continue;
      const steps = tidyEnds(g, from, to, chain(res, k, best.s), time, mode, km);
      const firstBus = steps[0];
      const lastBus = steps.at(-1);
      if (firstBus?.kind !== 'bus' || lastBus?.kind !== 'bus') continue;
      const firstStop = g.names.indexOf(g.trips[firstBus.trip]!.stops[firstBus.fromIdx]!.stop);
      const lastStop = g.names.indexOf(g.trips[lastBus.trip]!.stops[lastBus.toIdx]!.stop);
      const it = build(g, from, to, { steps, firstStop, lastStop });
      if (it && !results.some((r) => arriveMin(r) <= arriveMin(it))) results.push(it);
    }
  } else {
    // Backwards: times negated, connections reversed; the scan starts at the destination. Getting
    // off needs no buffer: the scan's boarding buffer is given back here
    const start = new Map<number, number>();
    for (const [s, m] of access(g, to, km)) start.set(s, -time + m - BUFFER);
    const egress = access(g, from, km);
    const res = scan(g, g.backward, start, MAX_BUSES);
    for (let k = 1; k <= MAX_BUSES; k++) {
      let best: { s: number; t: number } | undefined;
      for (const [s, m] of egress) {
        if (!offBus(res, k, s)) continue;
        const t = res.arr[k]![s]! + m;
        if (t < (best?.t ?? Infinity)) best = { s, t };
      }
      if (!best) continue;
      // The chain runs from the destination back to the origin: reverse each step, keep the order
      const back = chain(res, k, best.s).reverse();
      const steps = tidyEnds(g, from, to, back.map((x): Step => (x.kind === 'walk'
        ? { kind: 'walk', from: x.to, to: x.from }
        : { kind: 'bus', trip: x.trip, fromIdx: x.toIdx, toIdx: x.fromIdx })), time, mode, km);
      const firstBus = steps[0];
      const lastBus = steps.at(-1);
      if (firstBus?.kind !== 'bus' || lastBus?.kind !== 'bus') continue;
      const firstStop = g.names.indexOf(g.trips[firstBus.trip]!.stops[firstBus.fromIdx]!.stop);
      const lastStop = g.names.indexOf(g.trips[lastBus.trip]!.stops[lastBus.toIdx]!.stop);
      const it = build(g, from, to, { steps, firstStop, lastStop });
      if (it && arriveMin(it) <= time && !results.some((r) => leaveMin(r) >= leaveMin(it))) results.push(it);
    }
  }
  return results;
}

export interface RouteQuery {
  from: Place;
  to: Place;
  day: TransitDay;
  /** Minutes after midnight */
  time: number;
  mode: 'depart' | 'arrive';
  /** ISO date by which a trip must not be over */
  date: string;
  /** That very date (an interview's), not the usual day: nor a trip still to start */
  exact?: boolean;
}

/** Walking all the way, when it is short (WALK_ALL_KM of road at most) */
function walkAllTheWay(q: RouteQuery, target: number): Itinerary | undefined {
  const direct = walkKm(q.from, q.to);
  if (direct > WALK_ALL_KM) return undefined;
  const minutes = walkMinutes(direct);
  const leave = q.mode === 'arrive' ? target - minutes : q.time;
  const meters = Math.round(direct * 100) * 10;
  const it: Itinerary = {
    legs: [{ kind: 'walk', from: q.from.label, to: q.to.label, minutes, meters }],
    leave: fmt(leave), arrive: fmt(leave + minutes), minutes, transfers: 0, walkMeters: meters,
  };
  meta.set(it, { leave, arrive: leave + minutes, firstTrip: -1, lastTrip: -1 });
  return it;
}

/**
 * Itineraries for one query: the best ones (fewer changes vs better time), then up to two
 * more with an earlier bus ("arrive") or a later one ("depart"), and walking all the way when it
 * is short (recommended when it beats the buses). Sorted by leaving time.
 */
export function route(net: Network, q: RouteQuery): { itineraries: Itinerary[]; note?: string } {
  const target = q.mode === 'arrive' ? q.time - EARLY : q.time;
  const walking = walkAllTheWay(q, target);
  const g = graph(net, q);
  const why = net.validTo < q.date
    ? ' Gli orari in uso finiscono prima di questo giorno, almeno in parte: chi gestisce Job Radar può aggiornarli in Impostazioni → «Autobus».'
    : q.exact && g.leftOut ? ' Quel giorno gli orari possono essere diversi da quelli in uso: guarda in Google Maps.' : '';
  const noBus = !g.trips.length ? 'Nessuna corsa in orario per questo giorno.'
    : !access(g, q.from).size ? `Nessuna fermata entro ${ACCESS_KM.toLocaleString('it-IT')} km a piedi dalla partenza.`
    : !access(g, q.to).size ? `Nessuna fermata entro ${ACCESS_KM.toLocaleString('it-IT')} km a piedi dall'arrivo.`
    : undefined;
  if (noBus) return walking ? { itineraries: [{ ...walking, best: true }] } : { itineraries: [], note: noBus + why };

  // Earliest arrival alone favours long walks: search again with shorter walks and pick by a cost
  // where walking and changes count extra
  const both = (time: number) => [...search(g, q.from, q.to, time, q.mode), ...search(g, q.from, q.to, time, q.mode, SHORT_WALK_KM)];
  // (going back, a long ride to catch a bus at its first stop is no better than waiting for it)
  const cost = (it: Itinerary) => (q.mode === 'arrive' ? -leaveMin(it) : arriveMin(it) + 0.5 * it.minutes)
    + it.legs.reduce((n, l) => n + (l.kind === 'walk' ? l.minutes : 0), 0) + CHANGE_COST * it.transfers;
  const cheapest = (list: Itinerary[]) => list.reduce<Itinerary | undefined>((a, b) => (!a || cost(b) < cost(a) ? b : a), undefined);
  const found = both(target);
  const first = cheapest(found);
  const out: Itinerary[] = first ? [first] : [];
  // One more from the same search when it is a real alternative (e.g. fewer changes, or less walking)
  const other = cheapest(found.filter((it) => signature(it) !== signature(first!) && cost(it) - cost(first!) <= 20));
  if (other) out.push(other);
  // Another bus: the one before (to arrive on time) or after (to go back), twice.
  // "Another bus" = a different trip for the last bus (arrive) or the first one (depart).
  for (let i = 0; i < 2 && out.length; i++) {
    let next: Itinerary | undefined;
    if (q.mode === 'arrive') {
      const lastTrips = new Set(out.map((o) => meta.get(o)!.lastTrip));
      next = cheapest(both(Math.min(...out.map(arriveMin)) - 1).filter((it) => !lastTrips.has(meta.get(it)!.lastTrip)));
    } else {
      const firstTrips = new Set(out.map((o) => meta.get(o)!.firstTrip));
      next = cheapest(both(Math.max(...out.map(leaveMin)) + 1).filter((it) => !firstTrips.has(meta.get(it)!.firstTrip)));
    }
    if (!next) break;
    out.push(next);
  }

  // Walking all the way competes too: when the stops near home and near work are about the same ones, no bus links
  // them and the search, which needs a bus, goes through the centre and back
  if (walking) out.push(walking);
  // The recommended one, all things counted (an earlier direct bus can beat a later one with a change)
  const best = cheapest(out);

  // Dropped: an option that another one beats (leaves at about the same time or later, arrives
  // no later, costs less)
  const dominated = (it: Itinerary) => out.some((o) => o !== it && leaveMin(o) >= leaveMin(it) - 5
    && arriveMin(o) <= arriveMin(it) && cost(o) < cost(it));
  const itineraries = out
    .filter((it, i) => out.findIndex((o) => signature(o) === signature(it)) === i)
    .filter((it) => it === best || !dominated(it))
    // Far longer than the recommended one: a detour nobody would take
    .filter((it) => !best || it === best || it.minutes <= best.minutes * 1.6 + 10)
    .sort((a, b) => leaveMin(a) - leaveMin(b) || arriveMin(a) - arriveMin(b))
    .slice(0, 5)
    .map((it) => (it === best ? { ...it, best: true } : it));
  if (!itineraries.length) {
    return {
      itineraries,
      note: (q.mode === 'arrive'
        ? 'Nessun autobus fa arrivare in tempo con al massimo 2 cambi.'
        : 'Nessun autobus per il ritorno dopo quest\'ora con al massimo 2 cambi.') + why,
    };
  }
  return { itineraries };
}
