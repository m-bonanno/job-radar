import type { RemoteArea } from '../../../../shared/types.ts';
import type { Profile, RawJob } from '../types.ts';
import { stripHtml } from './http.ts';

// Pure mapping of freehire.me postings (no database, no network): kept apart so it can be unit tested.

const MAX_CITIES = 40;

export interface FreehireJob {
  public_slug: string;
  source?: string;
  apply_url?: string;
  url?: string;
  title: string;
  company?: string | null;
  location?: string | null;
  /** ISO codes of the countries the posting is in */
  countries?: string[] | null;
  description?: string | null;
  posted_at?: string | null;
  created_at?: string | null;
  enrichment?: { employment_type?: string | null } | null;
  /** The last day to apply, inclusive, when the source states one (YYYY-MM-DD) */
  application_deadline?: string | null;
  /** Set once the posting is no longer open: only the single posting's answer (GET /jobs/{slug}) has it */
  closed_at?: string | null;
}

/** A calendar day as freehire writes it (YYYY-MM-DD), else undefined */
export function freehireDay(v: string | null | undefined): string | undefined {
  const day = /^(\d{4}-\d{2}-\d{2})(?:$|T)/.exec(v?.trim() ?? '')?.[1];
  const at = day ? Date.parse(`${day}T00:00:00Z`) : NaN;
  // A real day of the calendar (not 31 June)
  return day && !Number.isNaN(at) && new Date(at).toISOString().startsWith(day) ? day : undefined;
}

/** When freehire says the posting closed (ISO), else undefined (open, or a value it doesn't send) */
export function freehireClosedAt(j: Pick<FreehireJob, 'closed_at'>): string | undefined {
  const at = j.closed_at ? Date.parse(j.closed_at) : NaN;
  return Number.isNaN(at) ? undefined : new Date(at).toISOString();
}

const EMPLOYMENT: Record<string, string> = {
  full_time: 'Tempo pieno', part_time: 'Part-time', internship: 'Stage', contract: 'Collaborazione', temporary: 'Tempo determinato',
};

/** Cities to search: the profile's search place and accepted places (unknown names simply match nothing) */
export function freehireCities(profile: Profile): string[] {
  const names = [profile.location.searchWhere, ...profile.location.allowedPlaces].map((p) => p.trim()).filter(Boolean);
  // The first spelling wins ("Perugia" over a later "perugia")
  const seen = new Set<string>();
  return names.filter((n) => !seen.has(n.toLowerCase()) && seen.add(n.toLowerCase())).slice(0, MAX_CITIES);
}

/** Where a freehire link is handed out: its redirect counts the click under this name */
export type FreehireSurface = 'api' | 'telegram';

const GO_LINK = /^https:\/\/freehire\.me\/api\/v1\/go\//;

/**
 * freehire's apply links are redirects that count the click and say where it came from (`src`): the
 * app's own page is `api`, a Telegram message `telegram`. Other links are returned unchanged.
 */
export function freehireLink(url: string, surface: FreehireSurface): string {
  if (!GO_LINK.test(url)) return url;
  const u = new URL(url);
  u.searchParams.set('src', surface);
  return u.toString();
}

/** The agent search sends plain text (description_format=text); HTML only if the format was not applied */
function descriptionText(d: string | null | undefined): string | undefined {
  if (!d?.trim()) return undefined;
  // Up to the last «>», as in stripHtml
  if (/<\/?(p|br|li|ul|div|b|strong|h\d)\b[^>]*>/i.test(d.slice(0, d.lastIndexOf('>') + 1))) return stripHtml(d);
  return d.replace(/(?<![ \t])[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** freehire's own source of a posting ("whatjobs-it", "teamtailor"), when it looks like one */
export function freehireVia(j: Pick<FreehireJob, 'source'>): string | undefined {
  const via = j.source?.trim().toLowerCase();
  return via && /^[a-z0-9][a-z0-9_.-]{1,39}$/.test(via) ? via : undefined;
}

/**
 * Sites whose postings freehire also carries but Job Radar leaves out: Indeed is never used (bot checks), and Adzuna's
 * terms ask for its link next to its postings, which only the Adzuna source gives. The searches exclude them; the check
 * here is a second guard. LinkedIn's come in (#334): freehire's API serves them whole, and no LinkedIn page is opened
 */
export const FREEHIRE_SKIPPED = ['indeed', 'adzuna'] as const;

/** Italian places by their English name, where it differs: LinkedIn's postings have it («Milan, Lombardy, Italy») */
const ITALIAN_PLACES = new Map(Object.entries({
  milan: 'Milano', rome: 'Roma', turin: 'Torino', naples: 'Napoli', genoa: 'Genova', florence: 'Firenze', venice: 'Venezia',
  padua: 'Padova', mantua: 'Mantova', syracuse: 'Siracusa',
  lombardy: 'Lombardia', piedmont: 'Piemonte', tuscany: 'Toscana', latium: 'Lazio', apulia: 'Puglia', sicily: 'Sicilia',
  sardinia: 'Sardegna', abruzzi: 'Abruzzo', 'aosta valley': "Valle d'Aosta", italy: 'Italia',
}));

/** A place in Italy as the filters and the merge of doubles read it: they compare names, so «Milan» would not be Milano */
export function italianPlace(location: string): string {
  return location.split(',').map((part) => {
    const name = part.trim().replace(/^greater (.+) metropolitan area$/i, '$1');
    return ITALIAN_PLACES.get(name.toLowerCase()) ?? name;
  }).join(', ');
}

export function freehireToRaw(j: FreehireJob): RawJob | undefined {
  const via = j.source?.trim().toLowerCase();
  if (!j.public_slug || !j.title || (FREEHIRE_SKIPPED as readonly (string | undefined)[]).includes(via)) return undefined;
  // The employer's page (paid plans only), else freehire's redirect to it, else the posting on freehire
  const link = j.url || (j.apply_url ? freehireLink(j.apply_url, 'api') : `https://freehire.me/jobs/${encodeURIComponent(j.public_slug)}`);
  const description = descriptionText(j.description);
  const location = j.location?.replace(/\s+/g, ' ').trim() || undefined;
  return {
    source: 'freehire',
    sourceId: j.public_slug,
    title: j.title.trim(),
    company: j.company?.trim() || undefined,
    // Only in Italy: Naples in Florida stays Naples
    location: location && j.countries?.includes('it') ? italianPlace(location) : location,
    description,
    url: link,
    postedAt: j.posted_at ?? j.created_at ?? undefined,
    contract: EMPLOYMENT[j.enrichment?.employment_type ?? ''],
    // The agent search serves the whole description, not the search preview
    fullText: description !== undefined,
    applyBy: freehireDay(j.application_deadline),
    via: freehireVia(j),
  };
}

/**
 * freehire geography for a remote area (geography values join into one OR-group). For Italy alone it also
 * leaves out "worldwide" postings open to a hundred countries (Italy among them): rarely a real option.
 */
export function freehireRemoteGeo(area: RemoteArea = 'it'): [string, string][] {
  if (area === 'it') return [['countries', 'it'], ['countries_only', 'true']];
  if (area === 'eu') return [['regions', 'eu']];
  if (area === 'americas') return [['regions', 'north_america'], ['regions', 'latam']];
  return [];
}

/** Marks a remote posting so the filters and the card read it as remote ("Da remoto · Milano") */
export function asRemote(job: RawJob): RawJob {
  return { ...job, location: job.location ? `Da remoto · ${job.location}` : 'Da remoto' };
}
