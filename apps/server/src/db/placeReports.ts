import type { DatabaseSync } from 'node:sqlite';
import { PLACE_REPORT_KEPT_DAYS } from '../../../../shared/rules.ts';
import type { HomePoint, PlaceSource } from '../../../../shared/types.ts';
import { daysAgo, now } from './clock.ts';
import { db } from './connection.ts';

// «Posizione sbagliata?» (#110): a person says a workplace, its km or its bus time is wrong. Each report keeps what
// the app used then, so the cases can be grouped by cause and fixed; Stato lists the open ones.

export interface PlaceReportRow {
  id: number;
  profile_id: string;
  job_id: string;
  created_at: string;
  wrong_place: number;
  wrong_km: number;
  wrong_bus: number;
  right_address: string | null;
  note: string | null;
  title: string;
  company: string | null;
  location: string | null;
  work_source: PlaceSource | null;
  work_address: string | null;
  work_lat: number | null;
  work_lon: number | null;
  work_approximate: number | null;
  place_name: string | null;
  lookup_v: number | null;
  distance_km: number | null;
  distance_precise: number | null;
  bus_minutes: number | null;
  bus_walk: number | null;
  home_point: HomePoint | null;
  closed_at: string | null;
}

/** A new report: everything but its id, date and state */
export type NewPlaceReport = Omit<PlaceReportRow, 'id' | 'created_at' | 'closed_at'>;

const COLUMNS = [
  'profile_id', 'job_id', 'wrong_place', 'wrong_km', 'wrong_bus', 'right_address', 'note', 'title', 'company', 'location',
  'work_source', 'work_address', 'work_lat', 'work_lon', 'work_approximate', 'place_name', 'lookup_v', 'distance_km',
  'distance_precise', 'bus_minutes', 'bus_walk', 'home_point',
] as const satisfies readonly (keyof NewPlaceReport)[];

/**
 * Store a report. One still open for the same job and profile keeps what the app used the first time (the cases are
 * about what it got wrong, not about the address the person typed since): what is wrong adds up, a new right
 * address or note replaces the old one.
 */
export function addPlaceReport(r: NewPlaceReport): void {
  const open = db.prepare('SELECT id FROM place_reports WHERE profile_id = ? AND job_id = ? AND closed_at IS NULL ORDER BY id DESC LIMIT 1')
    .get(r.profile_id, r.job_id) as { id: number } | undefined;
  if (open) {
    db.prepare(
      `UPDATE place_reports SET wrong_place = MAX(wrong_place, ?), wrong_km = MAX(wrong_km, ?), wrong_bus = MAX(wrong_bus, ?),
         right_address = COALESCE(?, right_address), note = COALESCE(?, note) WHERE id = ?`,
    ).run(r.wrong_place, r.wrong_km, r.wrong_bus, r.right_address, r.note, open.id);
    return;
  }
  db.prepare(`INSERT INTO place_reports (${COLUMNS.join(', ')}, created_at) VALUES (${COLUMNS.map(() => '?').join(', ')}, ?)`)
    .run(...COLUMNS.map((c) => r[c]), now());
}

const inList = (ids: readonly string[]) => ids.map(() => '?').join(', ');

/** The open reports of these profiles, newest first */
export function openPlaceReports(profileIds: readonly string[]): PlaceReportRow[] {
  if (!profileIds.length) return [];
  return db.prepare(
    `SELECT * FROM place_reports WHERE closed_at IS NULL AND profile_id IN (${inList(profileIds)}) ORDER BY created_at DESC, id DESC`,
  ).all(...profileIds) as unknown as PlaceReportRow[];
}

/** How many reports of these profiles were looked at */
export function closedPlaceReports(profileIds: readonly string[]): number {
  if (!profileIds.length) return 0;
  const row = db.prepare(
    `SELECT COUNT(*) AS n FROM place_reports WHERE closed_at IS NOT NULL AND profile_id IN (${inList(profileIds)})`,
  ).get(...profileIds) as { n: number };
  return row.n;
}

/** A report looked at (one closed already keeps its date) */
export function closePlaceReport(id: number): void {
  db.prepare('UPDATE place_reports SET closed_at = COALESCE(closed_at, ?) WHERE id = ?').run(now(), id);
}

/** Does this report exist? */
export const placeReportExists = (id: number): boolean =>
  db.prepare('SELECT 1 FROM place_reports WHERE id = ?').get(id) !== undefined;

/** The daily clean-up: reports looked at more than PLACE_REPORT_KEPT_DAYS ago */
export function prunePlaceReports(): number {
  return Number(db.prepare('DELETE FROM place_reports WHERE closed_at < ?').run(daysAgo(PLACE_REPORT_KEPT_DAYS)).changes);
}

/** A deleted profile's reports out of a database (this one or a copy, which may be older than this table) */
export function forgetPlaceReports(target: DatabaseSync, profileId: string): void {
  const has = target.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'place_reports'").get() !== undefined;
  if (has) target.prepare('DELETE FROM place_reports WHERE profile_id = ?').run(profileId);
}
