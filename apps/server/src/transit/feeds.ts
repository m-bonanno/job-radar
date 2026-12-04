import type { TransitFeed } from '../../../../shared/types.ts';
import { parseCsv } from './gtfs.ts';

// The Mobility Database's catalogue (mobilitydatabase.org, by MobilityData; its data is CC0): every public
// transport feed it knows, with the area it covers, its company, its licence and a copy kept by the Mobility
// Database. Downloaded whole and filtered here, so the home's position never leaves this computer
// (Impostazioni → «Autobus», feedImport.ts). Each feed's own licence is its company's: the page shows it.

export const CATALOG_URL = 'https://files.mobilitydatabase.org/feeds_v2.csv';
/** The only host feeds are downloaded from: the Mobility Database's copies, never an address the catalogue names */
export const FEED_HOST = 'files.mobilitydatabase.org';
/** A feed covers a home this close to its area too (its stops can be a walk away) */
export const MARGIN_KM = 3;
/** At most this many feeds are listed, the most local first */
export const MAX_LISTED = 40;

export interface CatalogFeed extends TransitFeed {
  /** The Mobility Database's copy of its latest version */
  url: string;
  box: { minLat: number; maxLat: number; minLon: number; maxLon: number };
}

/** "IT" → "Italia", in Italian; the code itself when unknown */
function countryName(code: string): string {
  try {
    return new Intl.DisplayNames(['it'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/**
 * The GTFS feeds of the catalogue that can be used: timetables (not real-time positions or bike sharing), still
 * listed (not "deprecated"), with no key to ask for, with their area and a copy on the Mobility Database
 */
export function parseCatalog(csv: string): CatalogFeed[] {
  const feeds: CatalogFeed[] = [];
  for (const r of parseCsv(csv)) {
    if (r.data_type !== 'gtfs' || r.status === 'deprecated' || r.status === 'development') continue;
    if (r['urls.authentication_type'] && r['urls.authentication_type'] !== '0') continue;
    const box = {
      minLat: Number(r['location.bounding_box.minimum_latitude'] || NaN),
      maxLat: Number(r['location.bounding_box.maximum_latitude'] || NaN),
      minLon: Number(r['location.bounding_box.minimum_longitude'] || NaN),
      maxLon: Number(r['location.bounding_box.maximum_longitude'] || NaN),
    };
    if (!Object.values(box).every(Number.isFinite)) continue;
    let url: URL;
    try {
      url = new URL(r['urls.latest'] ?? '');
    } catch {
      continue;
    }
    if (url.protocol !== 'https:' || url.hostname !== FEED_HOST || !r.id) continue;
    const country = r['location.country_code'] ?? '';
    const area = [r['location.municipality'], r['location.subdivision_name'], country && country !== 'IT' ? countryName(country) : '']
      .filter(Boolean).join(', ');
    const license = r['urls.license'] ?? '';
    feeds.push({
      id: r.id,
      provider: r.provider || r.id,
      name: r.name ?? '',
      area: area || (country ? countryName(country) : ''),
      license: /^https?:\/\//.test(license) ? license : null,
      inactive: r.status === 'inactive',
      url: url.href,
      box,
    });
  }
  return feeds;
}

/** Whether a point lies in the box, widened by `marginKm` */
export function covers(box: CatalogFeed['box'], p: { lat: number; lon: number }, marginKm = MARGIN_KM): boolean {
  const dLat = marginKm / 111;
  const dLon = marginKm / (111 * Math.max(0.1, Math.cos((p.lat * Math.PI) / 180)));
  return p.lat >= box.minLat - dLat && p.lat <= box.maxLat + dLat && p.lon >= box.minLon - dLon && p.lon <= box.maxLon + dLon;
}

/** The feeds whose area covers one of the homes, the smallest areas first (a town's buses before a region's trains) */
export function feedsNear(feeds: CatalogFeed[], homes: { lat: number; lon: number }[]): CatalogFeed[] {
  const size = (b: CatalogFeed['box']) => (b.maxLat - b.minLat) * (b.maxLon - b.minLon);
  return feeds
    .filter((f) => homes.some((h) => covers(f.box, h)))
    .sort((a, b) => Number(a.inactive) - Number(b.inactive) || size(a.box) - size(b.box))
    .slice(0, MAX_LISTED);
}

/** What the page shows of a feed (not its address or area box) */
export const feedView = ({ id, provider, name, area, license, inactive }: TransitFeed): TransitFeed =>
  ({ id, provider, name, area, license, inactive });
