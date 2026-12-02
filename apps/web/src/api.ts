import type { Application, AppSettings, ArchiveBucket, ArchivePage, AreaPlaces, CompanyRefreshPlan, CompanyRefreshScope, CoverLetter, LetterStyle, ListSort, Match, MatchList, ModelsState, SettingsUpdate, PollResult, PollSkip, Profile, QuickFilter, RouteResult, Status, TelegramChat, TransitDay, UserState } from '../../../shared/types.ts';

export type * from '../../../shared/types.ts';

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body) headers.set('Content-Type', 'application/json');
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers });
  } catch {
    // "Failed to fetch": the server is off, restarting, or the network is down
    throw new Error('Job Radar non risponde: forse si sta riavviando o il computer è spento. Riprova tra poco.');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `HTTP ${res.status}`);
  return body as T;
}

const enc = encodeURIComponent;
const post = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) });

export const api = {
  profiles: () => call<Profile[]>('/api/profiles'),
  saveProfile: (p: Profile) =>
    call<Profile & { searchStarted?: boolean; skipped?: PollSkip[]; homeWarning?: string }>(`/api/profiles/${enc(p.id)}`, { method: 'PUT', body: JSON.stringify(p) }),
  rescore: (id: string) => call<{ count: number }>(`/api/profiles/${enc(id)}/rescore`, { method: 'POST' }),
  deleteProfile: (id: string) => call<{ ok: true }>(`/api/profiles/${enc(id)}`, { method: 'DELETE' }),
  createProfile: (body: { name: string; town: string; queries: string[] }) => call<Profile>('/api/profiles', post(body)),
  /** PDF CV as base64; answers with how many characters of text were read from it */
  uploadCv: (id: string, fileName: string, data: string) =>
    call<{ profile: Profile; file: string; chars: number }>(`/api/profiles/${enc(id)}/cv`, post({ fileName, data })),
  removeCv: (id: string, file: string) => call<Profile>(`/api/profiles/${enc(id)}/cv/remove`, post({ file })),
  settings: () => call<AppSettings>('/api/settings'),
  telegramChats: () => call<TelegramChat[]>('/api/telegram/chats'),
  saveSettings: (patch: SettingsUpdate) => call<AppSettings>('/api/settings', { method: 'PUT', body: JSON.stringify(patch) }),
  models: () => call<ModelsState>('/api/models'),
  downloadModel: (id: string) => call<ModelsState>('/api/models/download', post({ id })),
  cancelDownload: () => call<ModelsState>('/api/models/cancel', { method: 'POST' }),
  selectModel: (id: string) => call<ModelsState>('/api/models/select', post({ id })),
  removeModel: (id: string) => call<ModelsState>('/api/models/remove', post({ id })),
  /** Districts and nearby towns of the profile's town (OpenStreetMap, cached on the server) */
  areas: (profileId: string) => call<AreaPlaces>(`/api/areas?profile=${enc(profileId)}`),
  /** Adds a posting by hand (text and/or link); answers with its card and what was checked */
  addJob: (profileId: string, body: { text: string; url: string }) =>
    call<{ match: Match; notes: string[] }>(`/api/profiles/${enc(profileId)}/jobs`, post(body)),
  /** Has the local AI write a cover letter for this job (can take a minute) */
  writeLetter: (m: Match, style: LetterStyle) => call<CoverLetter>(`/api/matches/${enc(m.profileId)}/${enc(m.jobId)}/letter`, post(style)),
  saveLetter: (m: Match, letter: Pick<CoverLetter, 'subject' | 'email' | 'message'>) =>
    call<CoverLetter>(`/api/matches/${enc(m.profileId)}/${enc(m.jobId)}/letter`, { method: 'PUT', body: JSON.stringify(letter) }),
  /** Saved jobs, applications and "Da vedere", whole */
  matches: (profileId: string) => call<MatchList>(`/api/matches?profile=${enc(profileId)}`),
  /** One page of an archive list with the list's filters (limit 0: only how many there are) */
  archive: (profileId: string, q: {
    bucket: ArchiveBucket; sort: ListSort; track: string; place: string; maxKm: number; query: string;
    quick: readonly QuickFilter[]; offset: number; limit: number;
  }) => call<ArchivePage>(`/api/matches/archive?${new URLSearchParams({
    profile: profileId, bucket: q.bucket, sort: q.sort, track: q.track, place: q.place, maxKm: String(q.maxKm), q: q.query,
    quick: q.quick.join(','), offset: String(q.offset), limit: String(q.limit),
  })}`),
  /** One match with the full description */
  match: (profileId: string, jobId: string) => call<Match>(`/api/matches/${enc(profileId)}/${enc(jobId)}`),
  setState: (m: Match, userState: UserState) =>
    call<Match>(`/api/matches/${enc(m.profileId)}/${enc(m.jobId)}`, { method: 'PATCH', body: JSON.stringify({ userState }) }),
  /** Date, stage and notes of an application */
  setApplication: (m: Match, app: Pick<Application, 'at' | 'stage' | 'notes'>) =>
    call<Match>(`/api/matches/${enc(m.profileId)}/${enc(m.jobId)}/application`, { method: 'PUT', body: JSON.stringify(app) }),
  /** Bus itineraries home → work and back (computed on the server, on this PC) */
  route: (m: Match, q: { day: TransitDay; start: string; end: string }) =>
    call<RouteResult>(`/api/route?${new URLSearchParams({ profile: m.profileId, job: m.jobId, ...q })}`),
  /** Workplace address typed by the user ('' removes it) */
  setWorkplace: (m: Match, address: string) =>
    call<Match>(`/api/matches/${enc(m.profileId)}/${enc(m.jobId)}/workplace`, { method: 'PUT', body: JSON.stringify({ address }) }),
  status: () => call<Status>('/api/status'),
  poll: (source?: string) => call<PollResult>('/api/poll', post({ source })),
  companyRefreshPlan: () => call<CompanyRefreshPlan>('/api/companies/refresh'),
  startCompanyRefresh: (scope: CompanyRefreshScope) => call<{ started: number }>('/api/companies/refresh', post({ scope })),
  resend: (profileId: string, opts: { jobId?: string; days?: number; limit?: number } = {}) =>
    call<{ count: number; alreadyThere: number }>('/api/telegram/resend', post({ profileId, ...opts })),
  testTelegram: (profileId: string, jobId?: string) => call<{ ok: true }>('/api/telegram/test', post({ profileId, jobId })),
};
