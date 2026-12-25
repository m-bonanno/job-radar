import { existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { GtfsNetwork } from './gtfs.ts';
import type { Trip } from './parse.ts';
import { TRANSIT_DIR, type StopLocation, type StopsFile } from './stops.ts';

// The imported timetable (data/transit/timetable.json + stops.json, written by `npm run
// transit:import` or by Impostazioni → «Autobus»), loaded once and again whenever the files change.

export interface Network {
  trips: Trip[];
  stops: Record<string, StopLocation>;
  sources: string[];
  validFrom: string;
  validTo: string;
  /** The Mobility Database feeds it was made from (Impostazioni → «Autobus»); null: imported by hand */
  feeds: string[] | null;
  /** Changes whenever the files are re-imported (part of cache keys) */
  version: string;
}

export const TIMETABLE_FILE = resolve(TRANSIT_DIR, 'timetable.json');
export const STOPS_FILE = resolve(TRANSIT_DIR, 'stops.json');
const TIMETABLE = TIMETABLE_FILE;
const STOPS = STOPS_FILE;

let cached: { key: string; network: Network } | undefined;

/** The network, or null when the timetable hasn't been imported */
export function loadNetwork(): Network | null {
  if (!existsSync(TIMETABLE) || !existsSync(STOPS)) return null;
  const key = `${statSync(TIMETABLE).mtimeMs}:${statSync(STOPS).mtimeMs}`;
  if (cached?.key === key) return cached.network;
  const t = JSON.parse(readFileSync(TIMETABLE, 'utf8')) as Omit<Network, 'stops' | 'version' | 'feeds'> & { feeds?: string[] };
  const s = JSON.parse(readFileSync(STOPS, 'utf8')) as StopsFile;
  // (the PDF timetables give a last day to a few night lines only)
  for (const trip of t.trips) trip.validUntil ??= t.validTo;
  cached = {
    key,
    network: { trips: t.trips, sources: t.sources, validFrom: t.validFrom, validTo: t.validTo, stops: s.stops, feeds: t.feeds ?? null, version: key },
  };
  return cached.network;
}

/** Writes a file whole or not at all: the loader never reads half of one */
function writeWhole(path: string, text: string): void {
  writeFileSync(`${path}.tmp`, text);
  renameSync(`${path}.tmp`, path);
}

/**
 * Saves a network read from GTFS feeds: `feeds` names the Mobility Database feeds it comes from (Impostazioni), and
 * `homes` what the homes were (the stops kept are the ones near them), so the app knows when to read them again
 */
export function saveNetwork(net: GtfsNetwork, made?: { feeds: string[]; homes: string }): void {
  mkdirSync(TRANSIT_DIR, { recursive: true });
  const generatedAt = new Date().toISOString();
  // The stops first: the timetable's new time is what tells the loader to read both again
  writeWhole(STOPS, JSON.stringify({ generatedAt, stops: net.stops, unresolved: [] }, null, 1));
  writeWhole(TIMETABLE, JSON.stringify({
    generatedAt, sources: net.sources, validFrom: net.validFrom, validTo: net.validTo, ...made, trips: net.trips,
  }));
}

/** The `homes` a saved network was made for (undefined: none, or imported by hand) */
export function savedHomes(): string | undefined {
  if (!existsSync(TIMETABLE)) return undefined;
  // The marker is near the start of the file: no need to parse the whole timetable
  const head = readFileSync(TIMETABLE, 'utf8').slice(0, 4096);
  return /"homes":"([^"]*)"/.exec(head)?.[1];
}

/** Deletes the timetable (no more «Come arrivare») */
export function removeNetwork(): void {
  for (const f of [TIMETABLE, STOPS]) if (existsSync(f)) unlinkSync(f);
  cached = undefined;
}
