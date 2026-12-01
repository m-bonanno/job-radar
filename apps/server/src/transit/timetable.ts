import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Trip } from './parse.ts';
import { TRANSIT_DIR, type StopLocation, type StopsFile } from './stops.ts';

// The imported timetable (data/transit/timetable.json + stops.json, written by `npm run
// transit:import`), loaded once and again whenever the files change.

export interface Network {
  trips: Trip[];
  stops: Record<string, StopLocation>;
  sources: string[];
  validFrom: string;
  validTo: string;
  /** Changes whenever the files are re-imported (part of cache keys) */
  version: string;
}

const TIMETABLE = resolve(TRANSIT_DIR, 'timetable.json');
const STOPS = resolve(TRANSIT_DIR, 'stops.json');

let cached: { key: string; network: Network } | undefined;

/** The network, or null when the timetable hasn't been imported */
export function loadNetwork(): Network | null {
  if (!existsSync(TIMETABLE) || !existsSync(STOPS)) return null;
  const key = `${statSync(TIMETABLE).mtimeMs}:${statSync(STOPS).mtimeMs}`;
  if (cached?.key === key) return cached.network;
  const t = JSON.parse(readFileSync(TIMETABLE, 'utf8')) as Omit<Network, 'stops' | 'version'>;
  const s = JSON.parse(readFileSync(STOPS, 'utf8')) as StopsFile;
  cached = { key, network: { trips: t.trips, sources: t.sources, validFrom: t.validFrom, validTo: t.validTo, stops: s.stops, version: key } };
  return cached.network;
}
