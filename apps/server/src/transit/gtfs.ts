import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import type { ServiceDay, Trip } from './parse.ts';
import type { StopLocation } from './stops.ts';

// Bus timetables from a GTFS feed (the open format most transport companies publish: a zip of CSV
// files), for any city: `npm run transit:import -- --gtfs <feed.zip or folder>`. It becomes the same
// network the PDF importer writes (trips with their stop times, stops with their positions), so the
// router and "Come arrivare" don't change.
//
// GTFS says on which dates each trip runs; the app asks by kind of day (school weekday, holiday weekday,
// Saturday, Sunday). Each kind is matched to a real date in the feed's validity: a trip runs on that kind
// of day when its service runs on that date.

// ---- reading the feed -------------------------------------------------------------------------

/** The files of a feed, by name: from a folder or a zip (stored or deflated entries) */
export function readFeed(path: string): Map<string, string> {
  const files = new Map<string, string>();
  if (statSync(path).isDirectory()) {
    for (const name of readdirSync(path).filter((f) => f.endsWith('.txt'))) files.set(name, readFileSync(resolve(path, name), 'utf8'));
    return files;
  }
  const zip = readFileSync(path);
  // End of central directory: the last 22+ bytes, signature 0x06054b50
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65_557); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error(`${basename(path)}: non è uno zip`);
  const entries = zip.readUInt16LE(eocd + 10);
  let p = zip.readUInt32LE(eocd + 16);
  for (let n = 0; n < entries; n++) {
    if (zip.readUInt32LE(p) !== 0x02014b50) throw new Error(`${basename(path)}: zip rovinato`);
    const method = zip.readUInt16LE(p + 10);
    const size = zip.readUInt32LE(p + 20);
    const nameLen = zip.readUInt16LE(p + 28);
    const extraLen = zip.readUInt16LE(p + 30);
    const commentLen = zip.readUInt16LE(p + 32);
    const local = zip.readUInt32LE(p + 42);
    const name = basename(zip.subarray(p + 46, p + 46 + nameLen).toString('utf8'));
    p += 46 + nameLen + extraLen + commentLen;
    if (!name.endsWith('.txt')) continue;
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + size);
    if (method !== 0 && method !== 8) throw new Error(`${name}: compressione non supportata`);
    files.set(name, (method === 8 ? inflateRawSync(data) : data).toString('utf8'));
  }
  return files;
}

/** Rows of a CSV file as objects (quoted fields, commas and quotes inside them, a BOM at the start) */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((f) => f !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f !== '')) rows.push(row);
  const [head, ...rest] = rows;
  if (!head) return [];
  const keys = head.map((h) => h.trim());
  return rest.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])));
}

// ---- dates and kinds of day ----------------------------------------------------------------------

/** "20261201" -> "2026-12-01" */
const isoOf = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
const WEEKDAY_COLS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;

/** Days the national holidays fall on (MM-DD), Sundays' service; Christmas, New Year and 1 May are special */
const HOLIDAYS = ['01-06', '04-25', '06-02', '08-15', '11-01', '12-08', '12-26'];
const SPECIAL = ['12-25', '01-01', '05-01'];

/** An Italian school day, roughly: mid September to early June, without the Christmas break */
export function inSchoolPeriod(iso: string): boolean {
  const md = iso.slice(5);
  if (md >= '06-09' && md <= '09-14') return false;
  return !(md >= '12-23' || md <= '01-06');
}

interface Service {
  weekdays: boolean[];
  start: string;
  end: string;
  added: Set<string>;
  removed: Set<string>;
}

function services(calendar: Record<string, string>[], dates: Record<string, string>[]): Map<string, Service> {
  const all = new Map<string, Service>();
  const get = (id: string) => {
    let s = all.get(id);
    if (!s) {
      s = { weekdays: Array(7).fill(false), start: '9999-12-31', end: '0000-01-01', added: new Set(), removed: new Set() };
      all.set(id, s);
    }
    return s;
  };
  for (const c of calendar) {
    const s = get(c.service_id!);
    s.weekdays = WEEKDAY_COLS.map((d) => c[d] === '1');
    s.start = isoOf(c.start_date!);
    s.end = isoOf(c.end_date!);
  }
  for (const d of dates) {
    const s = get(d.service_id!);
    const day = isoOf(d.date!);
    if (d.exception_type === '1') {
      s.added.add(day);
      if (day < s.start) s.start = day;
      if (day > s.end) s.end = day;
    } else if (d.exception_type === '2') s.removed.add(day);
  }
  return all;
}

function runs(s: Service, iso: string): boolean {
  if (s.removed.has(iso)) return false;
  if (s.added.has(iso)) return true;
  return iso >= s.start && iso <= s.end && s.weekdays[new Date(`${iso}T12:00:00Z`).getUTCDay()]!;
}

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * A real date of the feed for each kind of day: school and holiday weekdays (Monday to Saturday), Sundays,
 * the special holidays. Looked for from `today` (or the feed's start) over the feed's validity; a kind with
 * no such date in it uses the other period's date (a feed for winter only has no summer weekdays).
 */
export function referenceDates(all: Map<string, Service>, today: string): Map<ServiceDay, string> {
  const feedStart = [...all.values()].map((s) => s.start).sort()[0] ?? today;
  const to = [...all.values()].map((s) => s.end).sort().at(-1) ?? today;
  // From today, or from the feed's first day when it starts later (or is already over)
  const from = today < feedStart || today > to ? feedStart : today;
  const ref = new Map<ServiceDay, string>();
  for (let d = from, n = 0; d <= to && n < 400; d = addDays(d, 1), n++) {
    const md = d.slice(5);
    const wd = new Date(`${d}T12:00:00Z`).getUTCDay();
    if (SPECIAL.includes(md)) {
      if (!ref.has('HX')) ref.set('HX', d);
      continue;
    }
    if (wd === 0 || HOLIDAYS.includes(md)) {
      if (wd === 0 && !ref.has('H')) ref.set('H', d);
      continue;
    }
    const kind = `${inSchoolPeriod(d) ? 'S' : 'N'}${wd}` as ServiceDay;
    if (!ref.has(kind)) ref.set(kind, d);
  }
  for (let wd = 1; wd <= 6; wd++) {
    const s = `S${wd}` as ServiceDay;
    const nn = `N${wd}` as ServiceDay;
    if (!ref.has(s) && ref.has(nn)) ref.set(s, ref.get(nn)!);
    if (!ref.has(nn) && ref.has(s)) ref.set(nn, ref.get(s)!);
  }
  if (!ref.has('HX') && ref.has('H')) ref.set('HX', ref.get('H')!);
  return ref;
}

// ---- the network ---------------------------------------------------------------------------------

export interface GtfsNetwork {
  trips: Trip[];
  stops: Record<string, StopLocation>;
  sources: string[];
  validFrom: string;
  validTo: string;
}

const toMinutes = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return h === undefined || m === undefined || Number.isNaN(h) || Number.isNaN(m) ? undefined : h * 60 + m;
};

const km = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
};

/**
 * Stops are known by name in the app (two platforms of one stop are the same stop); stops that share a
 * name but are far apart ("Via Roma" in two towns) keep their own names, with the GTFS id after them.
 */
function stopNames(stops: Record<string, string>[]): { nameOf: Map<string, string>; located: Record<string, StopLocation> } {
  const byName = new Map<string, { id: string; lat: number; lon: number }[]>();
  for (const s of stops) {
    if (s.location_type && s.location_type !== '0') continue; // stations and entrances: the platforms are listed too
    const lat = Number(s.stop_lat);
    const lon = Number(s.stop_lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const name = (s.stop_name ?? '').trim() || s.stop_id!;
    byName.set(name, [...(byName.get(name) ?? []), { id: s.stop_id!, lat, lon }]);
  }
  const nameOf = new Map<string, string>();
  const located: Record<string, StopLocation> = {};
  for (const [name, list] of byName) {
    const together = list.every((s) => km(s, list[0]!) <= 0.4);
    for (const s of list) {
      const key = together ? name : `${name} (${s.id})`;
      nameOf.set(s.id, key);
      if (!located[key]) located[key] = { lat: s.lat, lon: s.lon, source: 'gtfs', approximate: false, matched: s.id };
    }
  }
  return { nameOf, located };
}

/** The network of a feed, with the kinds of day matched from `today` (ISO date) */
export function gtfsNetwork(files: Map<string, string>, today: string): GtfsNetwork {
  const need = (name: string) => {
    const text = files.get(name);
    if (text === undefined) throw new Error(`Nel feed GTFS manca ${name}`);
    return parseCsv(text);
  };
  const optional = (name: string) => parseCsv(files.get(name) ?? '');
  const agency = optional('agency.txt');
  const routes = new Map(need('routes.txt').map((r) => [r.route_id!, r]));
  const all = services(optional('calendar.txt'), optional('calendar_dates.txt'));
  if (!all.size) throw new Error('Nel feed GTFS mancano calendar.txt e calendar_dates.txt');
  const refs = referenceDates(all, today);
  const daysOf = new Map([...all].map(([id, s]) => [id, [...refs].filter(([, date]) => runs(s, date)).map(([kind]) => kind)]));
  const { nameOf, located } = stopNames(need('stops.txt'));

  // Stop times by trip, in order; a stop where nobody gets on or off is passed, not served
  const times = new Map<string, { seq: number; stop: string; time: number }[]>();
  for (const st of need('stop_times.txt')) {
    if (st.pickup_type === '1' && st.drop_off_type === '1') continue;
    const time = toMinutes(st.departure_time || st.arrival_time || '');
    const stop = nameOf.get(st.stop_id!);
    if (time === undefined || !stop) continue;
    const list = times.get(st.trip_id!) ?? [];
    list.push({ seq: Number(st.stop_sequence), stop, time });
    times.set(st.trip_id!, list);
  }

  const trips: Trip[] = [];
  for (const t of need('trips.txt')) {
    const days = daysOf.get(t.service_id!) ?? [];
    const stops = (times.get(t.trip_id!) ?? []).sort((a, b) => a.seq - b.seq).map(({ stop, time }) => ({ stop, time }));
    if (!days.length || stops.length < 2) continue;
    const r = routes.get(t.route_id!);
    trips.push({
      id: `gtfs:${t.trip_id}`,
      line: r?.route_short_name || r?.route_long_name || t.route_id!,
      route: t.trip_headsign || r?.route_long_name || '',
      dayType: 'GTFS',
      days,
      validUntil: all.get(t.service_id!)?.end,
      stops,
      source: { file: 'gtfs', page: 0, block: 0, column: 0 },
    });
  }
  const starts = [...all.values()].map((s) => s.start).sort();
  const ends = [...all.values()].map((s) => s.end).sort();
  const name = agency.map((a) => a.agency_name).filter(Boolean).join(', ') || 'feed GTFS';
  return {
    trips,
    stops: located,
    sources: [`${name} (GTFS, ${starts[0] ?? '?'} - ${ends.at(-1) ?? '?'})`],
    validFrom: starts[0] ?? today,
    validTo: ends.at(-1) ?? today,
  };
}

/** For the CLI: is this a feed (a zip, or a folder with stop_times.txt)? */
export const isFeed = (path: string) =>
  existsSync(path) && (path.endsWith('.zip') || (statSync(path).isDirectory() && existsSync(resolve(path, 'stop_times.txt'))));

