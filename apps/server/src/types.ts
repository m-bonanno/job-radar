import type { Profile, SourceId } from '../../../shared/types.ts';

export type { MatchStatus, Profile, SourceId, Track, UserState } from '../../../shared/types.ts';

/** A posting as returned by a source, before it is stored */
export interface RawJob {
  source: SourceId;
  sourceId: string;
  title: string;
  company?: string;
  location?: string;
  description?: string;
  url: string;
  postedAt?: string;
  salary?: string;
  contract?: string;
}

export interface Source {
  id: SourceId;
  label: string;
  /** False when the source is missing its API key */
  enabled(): boolean;
  pollMinutes(): number;
  /** Send one OR-combined search per track instead of one per query (fewer requests) */
  combineQueries?: boolean;
  search(query: string, profile: Profile): Promise<RawJob[]>;
  /** Fetch the full description when search results only carry a snippet */
  details?(sourceId: string): Promise<string | undefined>;
}

export interface Score {
  score: number;
  track: string;
  reasons: string[];
  redFlags: string[];
  /** 0-100: how genuine and concrete the posting looks (low = vague, lead-gen or scam-like) */
  trust: number;
  trustNotes: string[];
}
