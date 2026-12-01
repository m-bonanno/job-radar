export type SourceId = 'adzuna' | 'jooble' | 'linkedin';

export interface Track {
  id: string;
  label: string;
  /** 1 = preferred; higher numbers are fallbacks */
  priority: number;
  queries: string[];
}

export interface Profile {
  id: string;
  name: string;
  location: {
    label: string;
    /** Place name sent to the job sources */
    searchWhere: string;
    radiusKm: number;
    /** A job's location must mention one of these (unless it is remote) */
    allowedPlaces: string[];
    /** Places (towns or districts) that are never OK, also looked for in the description */
    blockedPlaces?: string[];
    allowRemote: boolean;
  };
  tracks: Track[];
  hours: string[];
  shiftsOk: boolean;
  exclude: { keywords: string[] };
  languages: string;
  notes: string;
  /** CV files relative to private/ */
  cvFiles: string[];
  notify: { telegram: boolean; minScore: number };
}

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

export type MatchStatus = 'pending' | 'filtered' | 'scored' | 'error';
export type UserState = 'new' | 'saved' | 'applied' | 'hidden';

export interface Score {
  score: number;
  track: string;
  reasons: string[];
  redFlags: string[];
  /** 0-100: how genuine and concrete the posting looks (low = vague, lead-gen or scam-like) */
  trust: number;
  trustNotes: string[];
}
