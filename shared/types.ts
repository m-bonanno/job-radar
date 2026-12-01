// Types shared by the server and the web UI (plain TS, no imports: both apps load it by relative path)

export type SourceId = 'jooble' | 'linkedin';
export type MatchStatus = 'pending' | 'filtered' | 'scored' | 'error';
export type UserState = 'new' | 'saved' | 'applied' | 'hidden';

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
    /** Locations too vague to judge (e.g. "Umbria"): left to the LLM. Default: umbria, italia, italy */
    vaguePlaces?: string[];
    allowRemote: boolean;
  };
  tracks: Track[];
  hours: string[];
  shiftsOk: boolean;
  /** Words or phrases that reject a job; a trailing * matches any ending ("provvigion*") */
  exclude: { keywords: string[] };
  languages: string;
  notes: string;
  /** CV files relative to private/ */
  cvFiles: string[];
  notify: { telegram: boolean; minScore: number };
  /**
   * Home address, geocoded once by the server (OpenStreetMap). The coordinates stay in the
   * profile file: distances to jobs are computed locally, never sent anywhere.
   */
  home?: { address: string; lat?: number; lon?: number };
}

/** A job as seen by one profile: the job, its score and what the user did with it */
export interface Match {
  jobId: string;
  profileId: string;
  source: SourceId;
  title: string;
  company: string | null;
  location: string | null;
  url: string;
  postedAt: string | null;
  salary: string | null;
  contract: string | null;
  firstSeenAt: string;
  status: MatchStatus;
  filterReason: string | null;
  score: number | null;
  track: string | null;
  reasons: string[];
  redFlags: string[];
  error: string | null;
  userState: UserState;
  notifiedAt: string | null;
  /** Full posting text: only in GET /api/matches/:profileId/:jobId (not in lists or live updates) */
  description?: string | null;
  trust: number | null;
  trustNotes: string[];
  /** Address of the company from OpenStreetMap, when found */
  companyAddress: string | null;
  /** Postings by the same company in the last COMPANY_WINDOW_DAYS days */
  companyPostings: number;
  telegramMessageId: number | null;
  /** A pending match deferred until then (e.g. waiting for the source to allow fetching its description) */
  retryAfter: string | null;
  /** Roles the posting hires for, picked by the LLM from JOB_ROLES (empty until scored) */
  roles: string[];
  /** Straight-line distance from the candidate's home, null when unknown (no home, remote, place not found) */
  distanceKm: number | null;
  /** True when measured to the company's address, false when to the town or district centre */
  distancePrecise: boolean;
}

export interface SourceStatus {
  id: SourceId;
  label: string;
  enabled: boolean;
  running: boolean;
  pollMinutes: number;
  lastRunAt: string | null;
  lastOkAt: string | null;
  lastError: string | null;
  lastFound: number | null;
  lastNew: number | null;
}

export type ScorerState = 'idle' | 'scoring' | 'llm-down';

/** A source a manual search did not start, and why (Italian, shown in the UI) */
export interface PollSkip {
  id: SourceId;
  reason: string;
}

/** POST /api/poll */
export interface PollResult {
  started: SourceId[];
  skipped: PollSkip[];
}

/** GET /api/status */
export interface Status {
  version: string;
  llm: { healthy: boolean; state: ScorerState };
  pending: number;
  telegram: { configured: boolean };
  sources: SourceStatus[];
}
