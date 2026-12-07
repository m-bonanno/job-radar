import { isStaffingAgency, PLACE_MIN_SCORE, showDistance, usesTransit } from '../../../shared/rules.ts';
import type {
  HomePoint, PlaceCheck, PlaceNumbers, PlaceReport, PlaceReportInput, PlaceSource, Profile, WorkplaceSource,
} from '../../../shared/types.ts';
import {
  addPlaceReport, closedPlaceReports, getPlace, getWorkplaceRow, normalize, openPlaceReports, placeRows, type PlaceReportRow,
  unscoredWorkplaces, type WorkplaceRow,
} from './db.ts';
import { workplaceOf } from './db/functions.ts';
import { LOOKUP_VERSION } from './company.ts';
import { homeCoords } from './geo.ts';
import { DETOUR, walkMinutes } from './transit/router.ts';
import { loadNetwork } from './transit/timetable.ts';
import { isRemote } from './workplace.ts';

// Wrong workplaces, km and bus times (#110): how often each happens (numbers only, never places, so they can be
// shared), and the cases people report with «Posizione sbagliata?», each with what the app used then. Both are for
// whoever manages Job Radar: a report is addressed to them, and the form says so.

/** How the profile's home point was placed */
export function homePoint(profile: Profile): HomePoint | 'none' {
  const home = profile.home;
  if (!home || home.lat === undefined || home.lon === undefined) return 'none';
  if (home.pinned) return 'pinned';
  return home.precision ?? 'unknown';
}

/** The workplace's source, the area split into the place the posting names and the town */
const placeSource = (source: WorkplaceSource, placeName: string | null): PlaceSource =>
  source === 'area' ? (placeName ? 'place' : 'town') : source;

/** Where the card says the work is (`workplaceOf`, as the match view), from what is stored only */
const cardSource = (row: WorkplaceRow): PlaceSource => placeSource(workplaceOf(row as unknown as Record<string, unknown>).workSource, row.place_name);

interface CardWorkplace {
  source: PlaceSource;
  address: string | null;
  lat: number | null;
  lon: number | null;
  approximate: boolean;
  lookupVersion: number | null;
}

/** The workplace the card shows, with its position: what is stored, no lookup and nothing written */
function cardWorkplace(row: WorkplaceRow): CardWorkplace {
  const source = cardSource(row);
  const at = (address: string | null, lat: number | null, lon: number | null, approximate = false, lookupVersion: number | null = null) =>
    ({ source, address, lat, lon, approximate, lookupVersion });
  switch (source) {
    case 'manual': return at(row.work_address, row.work_lat, row.work_lon);
    case 'company': return at(row.company_address, row.company_lat, row.company_lon, false, row.company_lookup_v);
    // Without a house number it is somewhere along the street
    case 'posting': return at(row.posting_address, row.posting_lat, row.posting_lon, !/\d/.test(row.posting_address ?? ''));
    case 'site': return at(row.company_site_address, row.company_site_lat, row.company_site_lon);
    case 'branch': return at(row.branch_address, row.branch_lat, row.branch_lon, false, row.branch_lookup_v);
    case 'place': return at(row.place_name, row.place_lat, row.place_lon, true);
    case 'town': {
      const town = row.location ? getPlace(normalize(row.location)) : undefined;
      return at(row.location, town?.found ? town.lat : null, town?.found ? town.lon : null, true);
    }
  }
}

/**
 * Store a report with what the card shows now for this job: the workplace, the km and bus time stored, how the home
 * was placed (never where). False when the job isn't this profile's.
 */
export function reportPlace(profile: Profile, jobId: string, input: PlaceReportInput): boolean {
  const row = getWorkplaceRow(jobId, profile.id);
  if (!row) return false;
  const work = isRemote(row) ? null : cardWorkplace(row);
  const home = homePoint(profile);
  addPlaceReport({
    profile_id: profile.id,
    job_id: jobId,
    wrong_place: input.place ? 1 : 0,
    wrong_km: input.km ? 1 : 0,
    wrong_bus: input.bus ? 1 : 0,
    right_address: input.address || null,
    note: input.note || null,
    title: row.title,
    company: row.company,
    location: row.location,
    work_source: work?.source ?? null,
    work_address: work?.address ?? null,
    work_lat: work?.lat ?? null,
    work_lon: work?.lon ?? null,
    work_approximate: work ? (work.approximate ? 1 : 0) : null,
    place_name: row.place_name,
    lookup_v: work?.lookupVersion ?? null,
    distance_km: row.distance_km,
    distance_precise: row.distance_precise,
    bus_minutes: row.bus_minutes,
    bus_walk: row.bus_walk,
    home_point: home === 'none' ? null : home,
  });
  return true;
}

/** Why a posting has only its town: what is stored about its employer and its text (no lookup) */
function countTownWhy(w: PlaceNumbers['townWhy'], r: WorkplaceRow, ai: boolean): void {
  if (r.company === null || isStaffingAgency(r.company)) w.noEmployer++;
  // The company check found no employer to look up (it read the company as publishing for an unnamed client)
  else if (r.company_key === null) w.forClient++;
  else if (r.company_checked_at === null || (r.company_lookup_v ?? 0) < LOOKUP_VERSION) w.notChecked++;
  else if (r.company_found !== 1 || r.company_lat === null) w.notOnMap++;
  else w.other++;
  // Only the AI reads the text for an address: nothing pending for a profile without one
  if (ai && r.posting_checked_at === null) w.textUnread++;
  w.sources[r.source] = (w.sources[r.source] ?? 0) + 1;
}

/** Minutes on foot along a straight line (× the router's detour), as «Come arrivare» walks */
const walkingMinutes = (km: number) => walkMinutes(km * DETOUR);

/**
 * How a profile's distances stand, over its scored postings from PLACE_MIN_SCORE that aren't hidden or expired (the ones whose
 * workplace is looked up), as their cards show them: no km, «circa», where the workplace comes from, and the bus
 * times missing or unlikely. `ai` false: the profile has no AI at all, and the loop places its unscored postings too
 * (to see, saved or applied: #230)
 */
export function placeNumbers(profile: Profile, transit: boolean, ai = true): PlaceNumbers {
  const n: PlaceNumbers = {
    profileId: profile.id,
    name: profile.name,
    home: homePoint(profile),
    total: 0,
    remote: 0,
    noDistance: 0,
    approximate: 0,
    bySource: { manual: 0, company: 0, posting: 0, site: 0, branch: 0, place: 0, town: 0 },
    townWhy: { noEmployer: 0, forClient: 0, notChecked: 0, notOnMap: 0, other: 0, textUnread: 0, sources: {} },
    bus: transit && usesTransit(profile) && homeCoords(profile) ? { expected: 0, missing: 0, slowerThanWalking: 0, overAnHour: 0 } : null,
  };
  const rows = placeRows(profile.id, PLACE_MIN_SCORE);
  for (const r of ai ? rows : [...rows, ...unscoredWorkplaces(profile.id)]) {
    if (isRemote(r)) {
      n.remote++;
      continue;
    }
    n.total++;
    const source = cardSource(r);
    n.bySource[source]++;
    if (source === 'town') countTownWhy(n.townWhy, r, ai);
    // The km the card shows: none when unknown, nor for the centre of the home's own town when home is near it
    const shown = r.distance_km !== null
      && showDistance({ distanceKm: r.distance_km, distancePrecise: r.distance_precise === 1, location: r.location, workArea: r.place_name }, profile);
    if (!shown) {
      n.noDistance++;
      continue;
    }
    if (r.distance_precise === 0) n.approximate++;
    // A bus time is due where the card shows a distance (updateBusMinutes)
    if (!n.bus) continue;
    n.bus.expected++;
    if (r.bus_minutes === null) {
      n.bus.missing++;
      continue;
    }
    if (r.bus_walk === 0 && r.bus_minutes > walkingMinutes(r.distance_km!)) n.bus.slowerThanWalking++;
    if (r.bus_minutes > 60) n.bus.overAnHour++;
  }
  return n;
}

function toReport(r: PlaceReportRow, profileName: string): PlaceReport {
  return {
    id: r.id,
    profileId: r.profile_id,
    profileName,
    createdAt: r.created_at,
    wrong: { place: r.wrong_place === 1, km: r.wrong_km === 1, bus: r.wrong_bus === 1 },
    rightAddress: r.right_address,
    note: r.note,
    title: r.title,
    company: r.company,
    location: r.location,
    used: {
      source: r.work_source,
      address: r.work_address,
      lat: r.work_lat,
      lon: r.work_lon,
      approximate: r.work_approximate === 1,
      lookupVersion: r.lookup_v,
      distanceKm: r.distance_km,
      distancePrecise: r.distance_precise === 1,
      busMinutes: r.bus_minutes,
      busWalk: r.bus_walk === 1,
      homePoint: r.home_point,
    },
    closedAt: r.closed_at,
  };
}

/**
 * Stato's numbers and open reports, of every profile (Stato is for whoever manages Job Radar). `noAi`: the profiles
 * with no AI at all (withoutAi), whose unscored postings are counted
 */
export function placeCheck(profiles: Profile[], noAi: ReadonlySet<string> = new Set()): PlaceCheck {
  const transit = loadNetwork() !== null;
  const ids = profiles.map((p) => p.id);
  const names = new Map(profiles.map((p) => [p.id, p.name]));
  return {
    profiles: profiles.map((p) => placeNumbers(p, transit, !noAi.has(p.id))),
    reports: openPlaceReports(ids).map((r) => toReport(r, names.get(r.profile_id) ?? r.profile_id)),
    closed: closedPlaceReports(ids),
  };
}
