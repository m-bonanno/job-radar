import type { Profile, RatingReason, SourceId, TasteSummary } from '../../../shared/types.ts';

export type { HomePrecision, MatchStatus, PollSkip, Profile, SourceId, Track, UserState } from '../../../shared/types.ts';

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
  /** The description is the whole posting, not a preview (the source said so) */
  fullText?: boolean;
  /** The last day to apply, inclusive, when the source states one (YYYY-MM-DD) */
  applyBy?: string;
  /** Where the source took it from, as it names it (freehire's "whatjobs-it", "teamtailor") */
  via?: string;
}

/** A job source's searching side (its name and terms for people: SOURCES in shared/sources.ts) */
export interface Source {
  id: SourceId;
  /** False when the source is switched off, or missing its API key */
  enabled(): boolean;
  /** A source that needs a key: whether it has one (switched off with its key, it is off, not «Manca la chiave») */
  hasKey?(): boolean;
  /** Asked when it isn't `enabled`: why, for one that is switched on but has nobody to search for (Italian) */
  unused?(): string | undefined;
  pollMinutes(): number;
  /** Send one OR-combined search per track instead of one per query (fewer requests) */
  combineQueries?: boolean;
  search(query: string, profile: Profile): Promise<RawJob[]>;
  /** The places `search` asks for, for a source that doesn't ask by radius: two profiles share a search only with the same ones */
  places?(profile: Profile): (string | number)[];
  /** Remote jobs in the profile's remote area (when it wants remote work); locations start "Da remoto" */
  searchRemote?(query: string, profile: Profile): Promise<RawJob[]>;
  /** Fetch the full description when search results only carry a snippet */
  details?(sourceId: string): Promise<string | undefined>;
  /** When the source is backing off (rate limited / blocked): ms epoch, 0 when not */
  pausedUntil?(): number;
  /** Its last pause wasn't followed by a working search yet (between two pauses, too) */
  backingOff?(): boolean;
  /** Why it is paused, for the status page (Italian), when it isn't the site asking to slow down */
  pauseNote?: string;
  /** Manual searches (button, profile save) are skipped when the last run is more recent than this */
  minManualGapMinutes?: number;
}

export interface Score {
  score: number;
  track: string;
  reasons: string[];
  redFlags: string[];
  /** 0-100: how genuine and concrete the posting looks (low = vague, lead-gen or scam-like) */
  trust: number;
  trustNotes: string[];
  /** Roles the posting hires for, from JOB_ROLES, most specific first */
  roles: string[];
  /** Set by the rules (judge.ts): the employer is left unnamed by a publisher that may not do so («Azienda non indicata») */
  anonymous?: boolean;
  /** The score before the profile's ratings moved it (the AI and the rules); missing: the same as `score` */
  fit?: number;
  /** `score` minus `fit`: what the ratings moved (judge.ts tasteMove) */
  tasteShift?: number;
  /** Why, for the card only (never in `reasons` or `redFlags`, which Telegram shows) */
  tasteNote?: string;
}

/** A posting the profile rated, as the taste question and the summary are told of it (its snapshot: ratings table) */
export interface RatedPosting {
  title: string;
  employer: string | null;
  town: string | null;
  roles: string[];
  /** As the card showed it ("1.200–1.600 €/mese") */
  pay: string | null;
  distanceKm: number | null;
  /** null: hidden with «Non mi interessa», without stars */
  stars: number | null;
  /** Hidden with «Non mi interessa» (with or without stars) */
  hidden: boolean;
  reasons: RatingReason[];
  note: string;
}

/** What the taste question is told of the person's taste: the summary and the rated postings most like this one */
export interface TastePrompt {
  summary: TasteSummary | null;
  examples: RatedPosting[];
}
