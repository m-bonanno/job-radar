// Types mirror apps/server/src (kept in sync by hand: the API is small)

export type UserState = 'new' | 'saved' | 'applied' | 'hidden';
export type MatchStatus = 'pending' | 'filtered' | 'scored' | 'error';

export interface Track {
  id: string;
  label: string;
  priority: number;
  queries: string[];
}

export interface Profile {
  id: string;
  name: string;
  location: {
    label: string;
    searchWhere: string;
    radiusKm: number;
    allowedPlaces: string[];
    blockedPlaces?: string[];
    allowRemote: boolean;
  };
  tracks: Track[];
  hours: string[];
  shiftsOk: boolean;
  exclude: { keywords: string[] };
  languages: string;
  notes: string;
  cvFiles: string[];
  notify: { telegram: boolean; minScore: number };
}

export interface Match {
  jobId: string;
  profileId: string;
  source: string;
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
  description: string | null;
  trust: number | null;
  trustNotes: string[];
  companyAddress: string | null;
  companyPostings: number;
  telegramMessageId: number | null;
}

export interface SourceStatus {
  id: string;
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

export interface Status {
  version: string;
  llm: { healthy: boolean; state: 'idle' | 'scoring' | 'llm-down' };
  pending: number;
  telegram: { configured: boolean };
  sources: SourceStatus[];
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `HTTP ${res.status}`);
  return body as T;
}

export const api = {
  profiles: () => call<Profile[]>('/api/profiles'),
  saveProfile: (p: Profile) => call<Profile & { searchStarted?: boolean }>(`/api/profiles/${p.id}`, { method: 'PUT', body: JSON.stringify(p) }),
  rescore: (id: string) => call<{ count: number }>(`/api/profiles/${id}/rescore`, { method: 'POST' }),
  matches: (profileId: string) => call<Match[]>(`/api/matches?profile=${encodeURIComponent(profileId)}`),
  setState: (m: Match, userState: UserState) =>
    call<Match>(`/api/matches/${m.profileId}/${encodeURIComponent(m.jobId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ userState }),
    }),
  status: () => call<Status>('/api/status'),
  poll: (source?: string) => call<{ started: string[] }>('/api/poll', { method: 'POST', body: JSON.stringify({ source }) }),
  resend: (profileId: string, opts: { jobId?: string; days?: number; limit?: number } = {}) =>
    call<{ count: number; alreadyThere: number }>('/api/telegram/resend', { method: 'POST', body: JSON.stringify({ profileId, ...opts }) }),
  testTelegram: (profileId: string, jobId?: string) =>
    call<{ ok: true }>('/api/telegram/test', { method: 'POST', body: JSON.stringify({ profileId, jobId }) }),
};

export function timeAgo(iso: string | null): string {
  if (!iso) return '';
  const min = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (min < 1) return 'ora';
  if (min < 60) return `${min} min fa`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h fa`;
  const d = Math.round(h / 24);
  return d === 1 ? 'ieri' : `${d} giorni fa`;
}

export function mapsUrl(company: string | null, location: string | null): string | undefined {
  const query = [company, location].filter(Boolean).join(', ');
  return query ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}` : undefined;
}
