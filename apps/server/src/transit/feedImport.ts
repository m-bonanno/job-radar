import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebStream } from 'node:stream/web';
import { TRANSIT_MAX_FEEDS as MAX_FEEDS } from '../../../../shared/rules.ts';
import type { TransitFeed, TransitFeedsState, TransitImport } from '../../../../shared/types.ts';
import { USER_AGENT } from '../config.ts';
import { getSetting, setSetting } from '../db.ts';
import { haversineKm } from '../geo.ts';
import { log } from '../log.ts';
import { listProfiles } from '../profiles.ts';
import { localDay } from '../time.ts';
import { CATALOG_URL, type CatalogFeed, FEED_HOST, feedsNear, feedView, parseCatalog } from './feeds.ts';
import { type FeedFiles, gtfsNetworks, zipFeed } from './gtfs.ts';
import { TRANSIT_DIR } from './stops.ts';
import { loadNetwork, removeNetwork, savedHomes, saveNetwork, TIMETABLE_FILE } from './timetable.ts';

// Impostazioni → «Autobus» (#111): bus timetables for any area, without a terminal. The Mobility Database's
// catalogue is downloaded whole and filtered here by the homes' positions (feeds.ts); the chosen feeds are
// downloaded from the Mobility Database's copies, read into one network around the homes (gtfs.ts) and saved
// as the timetable «Come arrivare» uses. Once a week they are asked for again (only a new version is
// downloaded) and read again; when a home moves, or a line ends, they are read again from the files kept here.

/** Stops farther than this from every home aren't kept: no one takes the bus to work from farther away */
export const AREA_KM = 40;
const CHECK_EVERY_MS = 7 * 86_400_000;
const TICK_MS = 6 * 3_600_000;
const CATALOG_TTL_MS = 3_600_000;
const MAX_CATALOG_BYTES = 40e6;
const MAX_FEED_BYTES = 400e6;
const FEEDS_DIR = resolve(TRANSIT_DIR, 'feeds');
const CHOSEN = 'transit:feeds';
const CHECKED = 'transit:feeds:checkedAt';

export const NO_HOME = "Prima scrivi l'indirizzo di casa in un profilo (Profilo → Dove): gli orari si cercano intorno a casa.";
const BUSY = 'Sto già scaricando gli orari: aspetta che finisca.';

/** A chosen feed, with what the last download answered (to ask only for a newer version) */
interface Chosen extends TransitFeed {
  url: string;
  etag?: string;
  modified?: string;
}

let job: TransitImport | null = null;
let busy = false;
let catalog: { at: number; feeds: CatalogFeed[] } | null = null;
/** Tells the open pages how it goes (the status icon), set when the loop starts */
let onProgress: () => void = () => undefined;

/** The import while it runs, for the status icon and «Stato» */
export const transitImportProgress = (): TransitImport | null => (busy ? job : null);

function chosen(): Chosen[] {
  try {
    const list: unknown = JSON.parse(getSetting(CHOSEN) || '[]');
    return Array.isArray(list) ? list.filter((f): f is Chosen => typeof f?.id === 'string' && typeof f?.url === 'string') : [];
  } catch {
    return [];
  }
}

/** The homes with a position: the feeds are found, and their stops kept, around them */
function homes(): { lat: number; lon: number }[] {
  return listProfiles().flatMap((p) => (p.home?.lat !== undefined && p.home.lon !== undefined ? [{ lat: p.home.lat, lon: p.home.lon }] : []));
}

/** Raised when gtfs.ts reads a feed in another way: the files kept here are read again at the first check */
const READER = 2;

/** What the homes are, to know when they moved (about 100 m), without keeping their positions a second time */
const homesKey = (list: { lat: number; lon: number }[]) =>
  createHash('sha256').update(READER + list.map((h) => `${h.lat.toFixed(3)},${h.lon.toFixed(3)}`).sort().join(';')).digest('hex').slice(0, 16);

export function transitFeedsState(): TransitFeedsState {
  const net = loadNetwork();
  return {
    current: net && { sources: net.sources, validTo: net.validTo, trips: net.trips.length, byApp: net.feeds !== null },
    chosen: chosen().map(feedView),
    checkedAt: getSetting(CHECKED) || null,
    job,
    homes: homes().length,
  };
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

async function readCatalog(): Promise<CatalogFeed[]> {
  if (catalog && Date.now() - catalog.at < CATALOG_TTL_MS) return catalog.feeds;
  const res = await fetch(CATALOG_URL, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`Mobility Database HTTP ${res.status}`);
  if (Number(res.headers.get('content-length')) > MAX_CATALOG_BYTES) throw new Error('catalogo troppo grande');
  catalog = { at: Date.now(), feeds: parseCatalog(await res.text()) };
  log(`[transit] catalogue: ${catalog.feeds.length} usable feeds`);
  return catalog.feeds;
}

/** The feeds that cover a home, or why there are none to show */
export async function nearFeeds(): Promise<TransitFeed[] | string> {
  const list = homes();
  if (!list.length) return NO_HOME;
  try {
    return feedsNear(await readCatalog(), list).map(feedView);
  } catch (err) {
    log(`[transit] catalogue: ${message(err)}`);
    return `L'elenco degli orari non si scarica ora (${message(err)}): riprova più tardi.`;
  }
}

const fileOf = (id: string) => resolve(FEEDS_DIR, `${id.replace(/[^\w.-]/g, '_')}.zip`);

/** Downloads a feed unless the copy kept here is still the latest: whether a new file was written */
async function download(f: Chosen, state: TransitImport): Promise<boolean> {
  const file = fileOf(f.id);
  const kept = existsSync(file);
  const url = new URL(f.url);
  if (url.protocol !== 'https:' || url.hostname !== FEED_HOST) throw new Error(`${f.provider}: indirizzo non consentito`);
  const headers: Record<string, string> = { 'User-Agent': USER_AGENT };
  if (kept && f.etag) headers['If-None-Match'] = f.etag;
  if (kept && f.modified) headers['If-Modified-Since'] = f.modified;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(20 * 60_000) });
  if (res.status === 304 && kept) return false;
  if (!res.ok || !res.body) throw new Error(`${f.provider}: Mobility Database HTTP ${res.status}`);
  const size = Number(res.headers.get('content-length')) || null;
  if (size && size > MAX_FEED_BYTES) throw new Error(`gli orari di ${f.provider} sono troppo grandi (${Math.round(size / 1e6)} MB)`);
  state.size = size;
  state.received = 0;
  let told = 0;
  const count = new Transform({
    transform(chunk: Buffer, _enc, done) {
      state.received += chunk.length;
      if (state.received > MAX_FEED_BYTES) return done(new Error(`gli orari di ${f.provider} sono troppo grandi`));
      if (Date.now() - told > 1000) {
        told = Date.now();
        onProgress();
      }
      done(null, chunk);
    },
  });
  const part = `${file}.part`;
  try {
    await pipeline(Readable.fromWeb(res.body as WebStream), count, createWriteStream(part));
    // What isn't a timetable doesn't take the place of the copy kept here
    if (!(await zipFeed(part)).has('stop_times.txt')) throw new Error(`${f.provider}: non è un orario`);
  } catch (err) {
    if (existsSync(part)) unlinkSync(part);
    throw err;
  }
  renameSync(part, file);
  f.etag = res.headers.get('etag') ?? undefined;
  f.modified = res.headers.get('last-modified') ?? undefined;
  return true;
}

/**
 * Downloads what is needed (all of it with `fetch`, else only the files missing here), reads the feeds into one
 * network around the homes and saves it; the choice is saved only then, so a failure keeps the timetable in use. One
 * that can't be downloaded goes on with the copy kept here, unless none can (no internet: tried again in a few hours)
 */
async function run(list: Chosen[], fetchNew: boolean): Promise<void> {
  const state: TransitImport = { phase: 'download', feed: null, done: 0, total: list.length, received: 0, size: null, error: null, at: null };
  job = state;
  mkdirSync(FEEDS_DIR, { recursive: true });
  let fresh = 0;
  const old: string[] = [];
  for (const [i, f] of list.entries()) {
    if (!fetchNew && existsSync(fileOf(f.id))) continue;
    Object.assign(state, { phase: 'download', feed: f.provider, done: i, received: 0, size: null });
    onProgress();
    try {
      if (await download(f, state)) fresh++;
    } catch (err) {
      old.push(f.provider);
      if (old.length === list.length || !existsSync(fileOf(f.id))) throw err;
      log(`[transit] ${f.provider}: not updated (${message(err)})`);
    }
  }
  const around = homes();
  if (!around.length) throw new Error(NO_HOME);
  const feeds: { id: string; files: FeedFiles }[] = [];
  for (const f of list) feeds.push({ id: f.id, files: await zipFeed(fileOf(f.id)) });
  const net = await gtfsNetworks(feeds, localDay(new Date()), {
    keep: (lat, lon) => around.some((h) => haversineKm(h, { lat, lon }) <= AREA_KM),
    onFeed: (i) => {
      Object.assign(state, { phase: 'read', feed: list[i]!.provider, done: i, received: 0, size: null });
      onProgress();
    },
  });
  if (!net.trips.length) throw new Error(`nessuna corsa di questi orari passa entro ${AREA_KM} km da casa`);
  saveNetwork(net, { feeds: list.map((f) => f.id), homes: homesKey(around) });
  setSetting(CHOSEN, JSON.stringify(list));
  // (one that couldn't be downloaded is asked for again the next day)
  if (fetchNew) setSetting(CHECKED, new Date(Date.now() - (old.length ? CHECK_EVERY_MS - 86_400_000 : 0)).toISOString());
  // The files of feeds no longer chosen go
  const keep = new Set(list.map((f) => fileOf(f.id)));
  for (const name of readdirSync(FEEDS_DIR)) if (!keep.has(resolve(FEEDS_DIR, name))) unlinkSync(resolve(FEEDS_DIR, name));
  log(`[transit] ${list.map((f) => f.provider).join(', ')}: ${fresh} downloaded, ${net.trips.length} trips, ${Object.keys(net.stops).length} stops`);
  Object.assign(state, { phase: 'done', feed: null, done: list.length, error: old.join(', ') || null, at: new Date().toISOString() });
}

/** Runs one import in the background: one at a time, its end (done or failed) kept in `job` for the page */
function start(work: () => Promise<void>): void {
  busy = true;
  job = { phase: 'catalog', feed: null, done: 0, total: 0, received: 0, size: null, error: null, at: null };
  onProgress();
  void work().catch((err: unknown) => {
    const why = message(err);
    log(`[transit] import failed: ${why}`);
    job = { ...(job ?? { phase: 'failed', feed: null, done: 0, total: 0, received: 0, size: null }), phase: 'failed', error: why, at: new Date().toISOString() };
  }).finally(() => {
    busy = false;
    onProgress();
  });
}

/** Use these feeds of the catalogue (read again now: their addresses may have changed); why not, or undefined */
export function chooseFeeds(ids: unknown): string | undefined {
  if (!Array.isArray(ids) || !ids.length || ids.length > MAX_FEEDS || !ids.every((id) => typeof id === 'string')) {
    return `Scegli da 1 a ${MAX_FEEDS} orari`;
  }
  if (busy) return BUSY;
  if (!homes().length) return NO_HOME;
  start(async () => {
    const all = await readCatalog();
    const before = new Map(chosen().map((c) => [c.id, c]));
    const list = (ids as string[]).map((id): Chosen => {
      const f = all.find((x) => x.id === id);
      if (!f) throw new Error('un orario scelto non è più nel catalogo: cerca di nuovo');
      const old = before.get(id);
      // The same address as last time: the file kept here is asked for only if newer
      return { ...feedView(f), url: f.url, ...(old?.url === f.url && { etag: old.etag, modified: old.modified }) };
    });
    await run(list, true);
  });
  return undefined;
}

/**
 * The chosen feeds asked for again (only a newer version is downloaded) and read again. The catalogue is read first
 * for their current addresses; if it doesn't answer, the old ones are used.
 */
export function refreshFeeds(): string | undefined {
  const list = chosen();
  if (!list.length) return 'Non hai ancora scelto degli orari';
  if (busy) return BUSY;
  start(async () => {
    const all = await readCatalog().catch(() => [] as CatalogFeed[]);
    for (const f of list) {
      const now = all.find((x) => x.id === f.id);
      if (now && now.url !== f.url) Object.assign(f, { url: now.url, etag: undefined, modified: undefined });
      if (now) Object.assign(f, feedView(now));
    }
    await run(list, true);
  });
  return undefined;
}

/** No more feeds: their files go, and the timetable made from them (one imported by hand stays) */
export function stopFeeds(): string | undefined {
  if (busy) return BUSY;
  if (loadNetwork()?.feeds) removeNetwork();
  if (existsSync(FEEDS_DIR)) for (const name of readdirSync(FEEDS_DIR)) unlinkSync(resolve(FEEDS_DIR, name));
  setSetting(CHOSEN, '[]');
  setSetting(CHECKED, '');
  job = null;
  log('[transit] feeds no longer used');
  return undefined;
}

/**
 * Every few hours: once a week the chosen feeds are asked for again; when a home moved (or a profile got one) they
 * are read again from the files kept here. Not while a timetable imported by hand is in use: that one stays.
 */
function tick(): void {
  const list = chosen();
  if (busy || !list.length) return;
  const net = loadNetwork();
  if (net && net.feeds === null) return;
  const checked = Date.parse(getSetting(CHECKED) || '') || 0;
  if (!net || Date.now() - checked >= CHECK_EVERY_MS) {
    refreshFeeds();
    return;
  }
  const around = homes();
  // A line that ended since they were read: the one after it is in the files kept here
  const [readOn, today] = [localDay(statSync(TIMETABLE_FILE).mtime), localDay(new Date())];
  const ended = net.trips.some((t) => t.validUntil! >= readOn && t.validUntil! < today);
  if (around.length && (ended || savedHomes() !== homesKey(around))) start(() => run(list, false));
}

/** Starts the weekly check; `progress` tells the open pages (the status icon) */
export function startTransitFeeds(progress: () => void): void {
  onProgress = progress;
  setTimeout(tick, 2 * 60_000).unref();
  setInterval(tick, TICK_MS).unref();
}

/** For the tests: forget the catalogue read and the last import */
export function resetTransitFeeds(): void {
  catalog = null;
  job = null;
}

/** For the tests: wait until the import in the background has finished */
export async function transitIdle(): Promise<void> {
  while (busy) await new Promise((r) => setTimeout(r, 10));
}
