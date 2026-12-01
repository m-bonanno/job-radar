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
  description?: string | null;
  posted_at?: string | null;
  created_at?: string | null;
  enrichment?: { employment_type?: string | null } | null;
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

export function freehireToRaw(j: FreehireJob): RawJob | undefined {
  if (!j.public_slug || !j.title || j.source === 'linkedin') return undefined;
  const link = j.url || j.apply_url;
  if (!link) return undefined;
  return {
    source: 'freehire',
    sourceId: j.public_slug,
    title: j.title.trim(),
    company: j.company?.trim() || undefined,
    location: j.location?.replace(/\s+/g, ' ').trim() || undefined,
    description: stripHtml(j.description ?? undefined),
    url: link,
    postedAt: j.posted_at ?? j.created_at ?? undefined,
    contract: EMPLOYMENT[j.enrichment?.employment_type ?? ''],
  };
}

/** freehire geography for a remote area (geography values join into one OR-group) */
export function freehireRemoteGeo(area: RemoteArea = 'it'): [string, string][] {
  if (area === 'it') return [['countries', 'it']];
  if (area === 'eu') return [['regions', 'eu']];
  if (area === 'americas') return [['regions', 'north_america'], ['regions', 'latam']];
  return [];
}

/** Marks a remote posting so the filters and the card read it as remote ("Da remoto · Milano") */
export function asRemote(job: RawJob): RawJob {
  return { ...job, location: job.location ? `Da remoto · ${job.location}` : 'Da remoto' };
}
