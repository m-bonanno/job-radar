import { now } from './clock.ts';
import { db } from './connection.ts';

// Places looked up on OpenStreetMap, cached: job locations (geo_places), a town's districts and the towns
// nearby (area_places)

export interface PlaceRow {
  key: string;
  found: number;
  lat: number | null;
  lon: number | null;
  checked_at: string;
}

export function getPlace(key: string): PlaceRow | undefined {
  return db.prepare('SELECT * FROM geo_places WHERE key = ?').get(key) as PlaceRow | undefined;
}

export function savePlace(key: string, coords: { lat: number; lon: number } | null): void {
  db.prepare(
    `INSERT INTO geo_places (key, found, lat, lon, checked_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET found = excluded.found, lat = excluded.lat, lon = excluded.lon,
       checked_at = excluded.checked_at`,
  ).run(key, coords ? 1 : 0, coords?.lat ?? null, coords?.lon ?? null, now());
}

export function getAreaPlaces(key: string): { data: string; checked_at: string } | undefined {
  return db.prepare('SELECT data, checked_at FROM area_places WHERE key = ?').get(key) as
    { data: string; checked_at: string } | undefined;
}

export function saveAreaPlaces(key: string, data: unknown): void {
  db.prepare(
    `INSERT INTO area_places (key, data, checked_at) VALUES (?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET data = excluded.data, checked_at = excluded.checked_at`,
  ).run(key, JSON.stringify(data), now());
}
