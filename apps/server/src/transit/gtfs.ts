import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { createInflateRaw, inflateRawSync } from 'node:zlib';
import { inSchoolPeriod } from '../../../../shared/rules.ts';
import type { TransitMode } from '../../../../shared/types.ts';
import type { ServiceDay, Trip } from './parse.ts';
import type { StopLocation } from './stops.ts';

// Bus timetables from a GTFS feed (the open format most transport companies publish: a zip of CSV
// files), for any city: chosen in Impostazioni → «Autobus» (feedImport.ts), or by hand with
// `npm run transit:import -- --gtfs <feed.zip or folder>`. It becomes the same network the PDF importer
// writes (trips with their stop times, stops with their positions), so the router and "Come arrivare"
// don't change. Several feeds (urban and suburban) become one network, and only the stops near the homes
// are kept: a zip is read file by file, row by row, so a big city's feed fits in memory.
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

/** The fields of one CSV record (quoted fields, commas and doubled quotes inside them) */
export function csvFields(record: string): string[] {
  const out: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < record.length; i++) {
    const c = record[i]!;
    if (quoted) {
      if (c === '"' && record[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      out.push(field.trim());
      field = '';
    } else field += c;
  }
  out.push(field.trim());
  return out;
}

/** The lines of a stream of bytes (UTF-8), without their \r\n or \n */
async function* linesOf(chunks: AsyncIterable<Buffer>): AsyncGenerator<string> {
  const decoder = new StringDecoder('utf8');
  let rest = '';
  for await (const chunk of chunks) {
    rest += decoder.write(chunk);
    let at = rest.indexOf('\n');
    let from = 0;
    while (at >= 0) {
      yield rest.slice(from, at).replace(/\r$/, '');
      from = at + 1;
      at = rest.indexOf('\n', from);
    }
    rest = rest.slice(from);
  }
  rest += decoder.end();
  if (rest) yield rest.replace(/\r$/, '');
}

/** Rows of a CSV read line by line: a quoted field may still hold a line break (an odd count of quotes) */
async function* csvRows(lines: AsyncIterable<string>): AsyncGenerator<Record<string, string>> {
  let keys: string[] | undefined;
  let pending = '';
  for await (const line of lines) {
    const record = pending ? `${pending}\n${line}` : line;
    if ((record.match(/"/g)?.length ?? 0) % 2) {
      pending = record;
      continue;
    }
    pending = '';
    if (!record.trim()) continue;
    const fields = csvFields(record);
    if (!keys) {
      keys = fields.map((k) => k.replace(/^\uFEFF/, ''));
      continue;
    }
    yield Object.fromEntries(keys.map((k, i) => [k, fields[i] ?? '']));
  }
}

/** A feed's files read row by row: from memory (a folder, the tests) or streamed from a zip */
export interface FeedFiles {
  has(name: string): boolean;
  rows(name: string): AsyncIterable<Record<string, string>>;
}

export function memoryFeed(files: Map<string, string>): FeedFiles {
  return {
    has: (name) => files.has(name),
    async* rows(name) {
      yield* parseCsv(files.get(name) ?? '');
    },
  };
}

/**
 * A zip's files, each inflated while it is read: only the list of files is read at first. Zips over 4 GB (ZIP64)
 * aren't read.
 */
export async function zipFeed(path: string): Promise<FeedFiles> {
  const name = basename(path);
  const entries = new Map<string, { method: number; compressed: number; start: number }>();
  const fh = await open(path, 'r');
  try {
    const { size } = await fh.stat();
    const tail = Buffer.alloc(Math.min(size, 65_557));
    await fh.read(tail, 0, tail.length, size - tail.length);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error(`${name}: non è uno zip`);
    const count = tail.readUInt16LE(eocd + 10);
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdOffset = tail.readUInt32LE(eocd + 16);
    if (count === 0xffff || cdOffset === 0xffffffff) throw new Error(`${name}: zip troppo grande`);
    const cd = Buffer.alloc(cdSize);
    await fh.read(cd, 0, cdSize, cdOffset);
    const head = Buffer.alloc(30);
    for (let n = 0, p = 0; n < count; n++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) throw new Error(`${name}: zip rovinato`);
      const method = cd.readUInt16LE(p + 10);
      const compressed = cd.readUInt32LE(p + 20);
      const nameLen = cd.readUInt16LE(p + 28);
      const local = cd.readUInt32LE(p + 42);
      const file = basename(cd.subarray(p + 46, p + 46 + nameLen).toString('utf8'));
      p += 46 + nameLen + cd.readUInt16LE(p + 30) + cd.readUInt16LE(p + 32);
      if (!file.endsWith('.txt') || entries.has(file)) continue;
      if (compressed === 0xffffffff || local === 0xffffffff) throw new Error(`${name}: zip troppo grande`);
      await fh.read(head, 0, 30, local);
      if (head.readUInt32LE(0) !== 0x04034b50) throw new Error(`${name}: zip rovinato`);
      entries.set(file, { method, compressed, start: local + 30 + head.readUInt16LE(26) + head.readUInt16LE(28) });
    }
  } finally {
    await fh.close();
  }
  return {
    has: (file) => entries.has(file),
    async* rows(file) {
      const e = entries.get(file);
      if (!e || !e.compressed) return;
      if (e.method !== 0 && e.method !== 8) throw new Error(`${file}: compressione non supportata`);
      const raw = createReadStream(path, { start: e.start, end: e.start + e.compressed - 1 });
      const bytes = e.method === 8 ? raw.pipe(createInflateRaw()) : raw;
      // A read error reaches the inflated stream, whose iterator then throws
      raw.on('error', (err) => bytes.destroy(err));
      try {
        yield* csvRows(linesOf(bytes));
      } finally {
        raw.destroy();
        bytes.destroy();
      }
    },
  };
}

// ---- dates and kinds of day ----------------------------------------------------------------------

/** "20261201" -> "2026-12-01" */
const isoOf = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
const WEEKDAY_COLS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;

/** Days the national holidays fall on (MM-DD; 4 October since 2026), Sundays' service; Christmas, New Year and 1 May are special */
const HOLIDAYS = ['01-06', '04-25', '06-02', '08-15', '10-04', '11-01', '12-08', '12-26'];
const SPECIAL = ['12-25', '01-01', '05-01'];

export interface Service {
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

/** The vehicle of a GTFS route_type, basic or extended; a bus when unknown (trolleybuses and coaches too) */
export function modeOf(type: string | undefined): TransitMode {
  const n = Number(type || NaN);
  if (n === 2 || (n >= 100 && n < 200)) return 'train';
  if (n === 0 || n === 5 || (n >= 900 && n < 1000)) return 'tram';
  if (n === 1 || n === 12 || (n >= 400 && n < 500)) return 'metro';
  if (n === 4 || n === 1000 || n === 1200) return 'ferry';
  if (n === 7 || n === 1400) return 'funicular';
  if (n === 6 || n === 1300) return 'cable';
  return 'bus';
}

const weekdayOf = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();

/** The kind of day a date is; null for a national holiday on a weekday (Sunday's service, but not a Sunday) */
function kindOf(d: string): ServiceDay | null {
  const md = d.slice(5);
  const wd = weekdayOf(d);
  if (SPECIAL.includes(md)) return 'HX';
  if (wd === 0) return 'H';
  if (HOLIDAYS.includes(md)) return null;
  return `${inSchoolPeriod(d) ? 'S' : 'N'}${wd}` as ServiceDay;
}

/**
 * The first two weeks in a row that can stand for a period (S school, N not), from a Monday on or (`step` -7) back:
 * each is its dates from Monday to Friday between `start` and `to`, without one national holiday at most (the
 * Christmas break has one every week in most years)
 */
function weeksOf(period: 'S' | 'N', monday: string, step: 7 | -7, start: string, to: string): string[][] {
  const weeks: string[][] = [];
  for (let m = monday; m <= to && addDays(m, 4) >= start && weeks.length < 2; m = addDays(m, step)) {
    const week = [0, 1, 2, 3, 4].map((i) => addDays(m, i)).filter((d) => d >= start && d <= to && kindOf(d)?.startsWith(period));
    // (31 December may run as a Saturday: like a national holiday, it stands for no day of its own)
    if (week.length >= 4) weeks.push(week.filter((d) => !d.endsWith('-12-31')));
    else if (weeks.length) break;
  }
  return weeks;
}

/**
 * A real date of the feed for each kind of day: school and holiday weekdays (Monday to Saturday), Sundays,
 * the special holidays. Looked for from `today` (or the feed's start) over the feed's validity, then back from
 * `today` (a feed in its last days); a kind with no such date in it uses the other period's date (a feed for winter
 * only has no summer weekdays). Monday to Saturday are of one week: a bus is offered from Monday to Friday only when
 * it runs on all five, and days of two weeks may be of two timetables.
 */
export function referenceDates(all: Map<string, Service>, today: string): Map<ServiceDay, string> {
  const feedStart = [...all.values()].map((s) => s.start).sort()[0] ?? today;
  const to = [...all.values()].map((s) => s.end).sort().at(-1) ?? today;
  // From today, or from the feed's first day when it starts later (or is already over)
  const from = today < feedStart || today > to ? feedStart : today;
  const ref = new Map<ServiceDay, string>();
  if (feedStart > to) return ref; // a calendar with no day at all
  for (let d = from, n = 0; d <= to && n < 400; d = addDays(d, 1), n++) {
    const kind = kindOf(d);
    if (kind && !ref.has(kind)) ref.set(kind, d);
  }
  for (let d = addDays(from, -1), n = 0; d >= feedStart && n < 400; d = addDays(d, -1), n++) {
    const kind = kindOf(d);
    if (kind && !ref.has(kind)) ref.set(kind, d);
  }
  // Of these weeks, the one where the fewest services miss a day they run on in another, each counting for the days it
  // runs on: a town's own holiday, a new timetable halfway (one that isn't in use in that week misses nothing, nor does
  // one that most of these weeks don't have: the buses of three days without school). Sunday's service has no say, as it
  // runs on that holiday, unless it is an everyday one
  const usual = (weeks: string[][]) => {
    const on = [...all.values()].filter((s) => !runs(s, ref.get('H') ?? '') || weeks.some((week) => week.every((d) => runs(s, d))))
      .map((s) => ({ s, days: weeks.map((week) => week.filter((d) => runs(s, d)).map(weekdayOf)) }));
    const missed = weeks.map((week, w) => on.filter(({ s, days }) => (days[w]!.length
        || (s.start <= week[0]! && s.end >= week.at(-1)! && days.filter((d) => d.length).length * 2 >= days.length))
      && (s.end < from || week.map(weekdayOf).some((wd) => !days[w]!.includes(wd) && days.some((other) => other.includes(wd)))))
      .reduce((n, { days }) => n + Math.max(...days.map((d) => d.length)), 0));
    return weeks.map((week, w) => ({ week, w })).filter(({ w }) => on.some(({ days }) => days[w]!.length)).sort((a, b) => missed[a.w]! - missed[b.w]!)[0]?.week;
  };
  const next = addDays(from, (8 - weekdayOf(from)) % 7);
  const standing = (period: 'S' | 'N') => {
    const ahead = weeksOf(period, next, 7, feedStart, to);
    // The week under way comes after the next two, but before one still weeks away: across a break it may be of another timetable
    const near = ahead.filter((week) => week[0]! < addDays(next, 14));
    const now = weeksOf(period, addDays(next, -7), 7, feedStart, [addDays(next, -1), to].sort()[0]!);
    // None left (a break the feed doesn't outlast): the last ones before it. A week whose services have mostly ended is out
    const goOn = (week: string[]) => {
      const on = [...all.values()].filter((s) => s.start !== s.end && week.some((d) => runs(s, d)));
      return on.filter((s) => s.end >= from).length * 2 >= on.length;
    };
    return usual([...near, ...now.filter(goOn), ...ahead.slice(near.length)]) ?? usual(weeksOf(period, addDays(next, -14), -7, feedStart, to).filter(goOn))
      // No bus on the days without school of this feed: not the school ones in their place
      ?? (period === 'N' ? [...ahead, ...now][0] : undefined);
  };
  const [school, holidays] = [standing('S'), standing('N')];
  // (one the feed has no such week for, as school days asked in summer: the buses that run now)
  for (const [period, week] of [['S', school ?? holidays], ['N', holidays ?? school]] as const) {
    if (!week) continue;
    // (the national holiday in it runs as another of its days)
    for (let wd = 1; wd <= 5; wd++) ref.set(`${period}${wd}` as ServiceDay, week.find((d) => weekdayOf(d) === wd) ?? week[0]!);
    const saturday = addDays(week[0]!, 6 - weekdayOf(week[0]!));
    if (saturday <= to && kindOf(saturday)?.endsWith('6')) ref.set(`${period}6`, saturday);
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
 * A feed may time only a trip's main stops: the others get an estimate, by how far along they are between the two timed
 * around them. Left out: those before the first or after the last, or with a stop too far from home to be kept between
 */
function timed<T extends { time: number; at?: { lat: number; lon: number } }>(order: T[]): T[] {
  const known = order.flatMap((o, i) => (Number.isNaN(o.time) ? [] : [i]));
  known.slice(1).forEach((b, k) => {
    const a = known[k]!;
    if (b === a + 1) return;
    const way = [0];
    for (let i = a + 1; i <= b; i++) way.push(way.at(-1)! + (order[i]!.at && order[i - 1]!.at ? km(order[i]!.at!, order[i - 1]!.at!) : NaN));
    // (rounded down: better a minute early at the stop)
    for (let i = a + 1; i < b; i++) order[i]!.time = Math.floor(order[a]!.time + ((order[b]!.time - order[a]!.time) * way[i - a]!) / way.at(-1)!);
  });
  return order.slice(known[0] ?? order.length, (known.at(-1) ?? 0) + 1).filter((o) => !Number.isNaN(o.time));
}

interface FeedStop {
  /** The feed's stop_id */
  id: string;
  name: string;
  lat: number;
  lon: number;
}

/** Two minutes on foot: what every change leaves anyway (router.ts, BUFFER) */
const SAME_KM = 0.1;

/**
 * Stops are known by name in the app (two platforms of one stop are the same stop, and so is a stop that two feeds
 * share, where one can change); stops that share a name but are more than SAME_KM apart ("Via Roma" in two towns, the
 * two sides of a big square) are stops of their own, with a walk between them: their names have a tab and the id of
 * the first of them after them, never shown (`prettyStop`). The key of each stop, in the order given.
 */
function stopNames(stops: FeedStop[]): { keys: string[]; located: Record<string, StopLocation> } {
  const byName = new Map<string, number[]>();
  stops.forEach((s, i) => byName.set(s.name, [...(byName.get(s.name) ?? []), i]));
  const keys: string[] = [];
  const located: Record<string, StopLocation> = {};
  for (const [name, list] of byName) {
    const first = stops[list[0]!]!;
    const together = list.every((i) => km(stops[i]!, first) <= SAME_KM);
    const made: string[] = [];
    for (const i of list) {
      const s = stops[i]!;
      let key = made.find((k) => km(located[k]!, s) <= SAME_KM);
      if (key === undefined) {
        key = together ? name : `${name}\t${s.id}`;
        // Two feeds that give the same id to far-apart stops of the same name
        for (let n = 2; located[key]; n++) key = `${name}\t${s.id} ${n}`;
        located[key] = { lat: s.lat, lon: s.lon, source: 'gtfs', approximate: false, matched: s.id };
        made.push(key);
      }
      keys[i] = key;
    }
  }
  return { keys, located };
}

/** How many stop times a network may keep: more doesn't fit in the memory of an ordinary computer */
export const MAX_STOP_TIMES = 4_000_000;

export interface NetworkOptions {
  /** Keep only the stops this says yes to (near the homes); all of them without it */
  keep?: (lat: number, lon: number) => boolean;
  /** Before each feed is read (its index) */
  onFeed?: (index: number) => void;
}

const collect = async <T>(rows: AsyncIterable<T>) => {
  const out: T[] = [];
  for await (const r of rows) out.push(r);
  return out;
};

/** The network of a feed, with the kinds of day matched from `today` (ISO date) */
export function gtfsNetwork(files: FeedFiles, today: string, opts: NetworkOptions = {}): Promise<GtfsNetwork> {
  return gtfsNetworks([{ id: '', files }], today, opts);
}

/**
 * One network from several feeds (urban and suburban): each matched to the kinds of day on its own dates; trips
 * named after their feed when there are several. Only the stops `keep` allows, and the trips that stop at two of
 * them at least, cut to those stops (a trip that leaves the area and comes back keeps its times).
 */
export async function gtfsNetworks(feeds: { id: string; files: FeedFiles }[], today: string, opts: NetworkOptions = {}): Promise<GtfsNetwork> {
  const stops: FeedStop[] = [];
  // Each feed's trips with their stop times as they were read: sequence, place in `stops`, minutes, …
  const parts: { name: string; trips: { trip: Trip; flat: number[]; every?: number[] }[]; starts: string[]; ends: string[] }[] = [];
  let kept = 0;
  for (const [index, { id, files }] of feeds.entries()) {
    opts.onFeed?.(index);
    for (const f of ['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt']) {
      if (!files.has(f)) throw new Error(`Nel feed GTFS manca ${f}`);
    }
    const all = services(await collect(files.rows('calendar.txt')), await collect(files.rows('calendar_dates.txt')));
    if (!all.size) throw new Error('Nel feed GTFS mancano calendar.txt e calendar_dates.txt');
    const first = [...all.values()].map((s) => s.start).sort()[0];
    const last = [...all.values()].map((s) => s.end).sort().at(-1);
    const refs = referenceDates(all, today);
    const daysOf = new Map([...all].map(([sid, s]) => [sid, [...refs].filter(([, date]) => runs(s, date)).map(([kind]) => kind)]));

    // The stops kept, by the feed's stop_id: their place in `stops`
    const indexOf = new Map<string, number>();
    for await (const s of files.rows('stops.txt')) {
      if (s.location_type && s.location_type !== '0') continue; // stations and entrances: the platforms are listed too
      const lat = Number(s.stop_lat);
      const lon = Number(s.stop_lon);
      if (!s.stop_id || !Number.isFinite(lat) || !Number.isFinite(lon) || (opts.keep && !opts.keep(lat, lon))) continue;
      indexOf.set(s.stop_id, stops.length);
      stops.push({ id: s.stop_id, name: (s.stop_name ?? '').trim() || s.stop_id, lat, lon });
    }

    const agency = await collect(files.rows('agency.txt'));
    const agencyName = new Map(agency.map((a) => [a.agency_id ?? '', (a.agency_name ?? '').trim()]));
    const routes = new Map<string, { short: string; long: string; mode: TransitMode; operator: string }>();
    for await (const r of files.rows('routes.txt')) {
      const operator = agencyName.get(r.agency_id ?? '') || (agency.length === 1 ? (agency[0]!.agency_name ?? '').trim() : '');
      routes.set(r.route_id!, { short: r.route_short_name ?? '', long: r.route_long_name ?? '', mode: modeOf(r.route_type), operator });
    }
    const prefix = feeds.length > 1 ? `gtfs:${id}:` : 'gtfs:';
    const trips = new Map<string, Trip>();
    for await (const t of files.rows('trips.txt')) {
      const days = daysOf.get(t.service_id!) ?? [];
      if (!days.length) continue;
      const service = all.get(t.service_id!)!;
      const r = routes.get(t.route_id!);
      trips.set(t.trip_id!, {
        id: `${prefix}${t.trip_id}`,
        line: r?.short || r?.long || t.route_id!,
        route: t.trip_headsign || r?.long || '',
        dayType: 'GTFS',
        days,
        // (a service of one date: its runs go on under the other dates')
        validFrom: service.start === service.end ? first : service.start,
        validUntil: service.start === service.end ? last : service.end,
        stops: [],
        ...(r && r.mode !== 'bus' ? { mode: r.mode } : {}),
        ...(r?.operator ? { operator: r.operator } : {}),
        source: { file: 'gtfs', page: 0, block: 0, column: 0 },
      });
    }

    // A line given as «every 5 minutes» (often a metro) is one sample run here, and when each of its runs starts
    const every = new Map<string, number[]>();
    for await (const f of files.rows('frequencies.txt')) {
      const [from, to, step] = [toMinutes(f.start_time ?? ''), toMinutes(f.end_time ?? ''), Math.max(1, Number(f.headway_secs) / 60)];
      if (!trips.has(f.trip_id!) || from === undefined || to === undefined || !step) continue;
      const list = every.get(f.trip_id!) ?? [];
      for (let t = from; t < to; t += step) list.push(Math.round(t));
      every.set(f.trip_id!, list);
    }

    // Stop times by trip: sequence, stop, minutes, where nobody gets on (1) or off (2): with both it is passed, not served.
    // What must be booked by phone (2 in the feed) counts as not possible: «Come arrivare» can't say so
    const not = (type?: string) => type === '1' || type === '2';
    const times = new Map<string, number[]>();
    for await (const st of files.rows('stop_times.txt')) {
      if (not(st.pickup_type) && not(st.drop_off_type)) continue;
      const stop = indexOf.get(st.stop_id!);
      const starts = every.get(st.trip_id!);
      // (a sample run's first stop counts its times, even one far from home)
      if ((stop === undefined && !starts) || !trips.has(st.trip_id!)) continue;
      const list = times.get(st.trip_id!) ?? [];
      list.push(Number(st.stop_sequence), stop ?? -1, toMinutes(st.departure_time || st.arrival_time || '') ?? NaN, not(st.pickup_type) ? 1 : not(st.drop_off_type) ? 2 : 0);
      times.set(st.trip_id!, list);
      kept += stop === undefined ? 1 : starts?.length ?? 1;
      if (kept > MAX_STOP_TIMES) throw new Error('Questi orari sono troppo grandi per questo computer: scegline di più piccoli');
    }
    parts.push({
      name: agency.map((a) => a.agency_name).filter(Boolean).join(', ') || 'feed GTFS',
      trips: [...trips].flatMap(([tripId, trip]) => (times.has(tripId) ? [{ trip, flat: times.get(tripId)!, every: every.get(tripId) }] : [])),
      starts: [...all.values()].map((s) => s.start),
      ends: [...all.values()].map((s) => s.end),
    });
  }

  const { keys, located } = stopNames(stops);
  const trips: Trip[] = [];
  const used = new Set<string>();
  for (const part of parts) {
    // One run written under several services (Monday to Thursday and Friday, one a date) is one trip, on all their days. Not
    // under one that has the five weekdays, or none: that needs no other, and may end before it
    const written = new Map<string, Trip>();
    const partial = ({ days }: Trip) => ['S', 'N'].some((p) => [1, 2, 3, 4].includes(days.filter((d) => d[0] === p && d[1]! < '6').length));
    for (const { trip: t, flat, every } of part.trips) {
      const all: { seq: number; at: FeedStop | undefined; stop: string | undefined; time: number; not: number }[] = [];
      for (let i = 0; i < flat.length; i += 4) all.push({ seq: flat[i]!, at: stops[flat[i + 1]!], stop: keys[flat[i + 1]!], time: flat[i + 2]!, not: flat[i + 3]! });
      const order = timed(all.sort((a, b) => a.seq - b.seq));
      const stopping = order.flatMap(({ stop, time, not }) => (
        stop === undefined ? [] : [{ stop, time, ...(not === 1 && { noOn: true }), ...(not === 2 && { noOff: true }) }]));
      if (stopping.length < 2) continue;
      for (const s of stopping) used.add(s.stop);
      for (const start of every ?? [order[0]!.time]) {
        const later = start - order[0]!.time;
        const trip = { ...t, ...(every && { id: `${t.id}@${start}` }), stops: stopping.map((s) => ({ ...s, time: s.time + later })) };
        const key = JSON.stringify([trip.line, trip.operator, trip.stops, partial(trip) || trip.id]);
        const same = written.get(key);
        if (same) {
          same.days = [...new Set([...same.days, ...trip.days])];
          if (trip.validFrom! < same.validFrom!) same.validFrom = trip.validFrom;
          if (trip.validUntil! > same.validUntil!) same.validUntil = trip.validUntil;
          continue;
        }
        written.set(key, trip);
        trips.push(trip);
      }
    }
  }
  const starts = parts.flatMap((p) => p.starts).sort();
  // The day after which something is missing: the first feed's to end
  const ends = parts.map((p) => p.ends.sort().at(-1)!).sort();
  return {
    trips,
    // Only the stops a trip serves
    stops: Object.fromEntries(Object.entries(located).filter(([key]) => used.has(key))),
    sources: parts.map((p) => `${p.name} (GTFS, ${p.starts.sort()[0] ?? '?'} - ${p.ends.sort().at(-1) ?? '?'})`),
    validFrom: starts[0] ?? today,
    validTo: ends[0] ?? today,
  };
}

/** For the CLI: is this a feed (a zip, or a folder with stop_times.txt)? */
export const isFeed = (path: string) =>
  existsSync(path) && (path.endsWith('.zip') || (statSync(path).isDirectory() && existsSync(resolve(path, 'stop_times.txt'))));

