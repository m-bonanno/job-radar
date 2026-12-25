import type { ApiBody, ApiError, ApiReply, ApiRequest, ApiRoute } from '../../../shared/api.ts';
import type {
  Bucket, Career, CompanyRefreshScope, CvDoc, DesktopFolder, LetterStyle, ListSort, Match, PlaceReportInput, Profile, QuickFilter, SettingsUpdate, SourceId,
  TasteSummary, TransitDay, UserState,
} from '../../../shared/types.ts';
import type { CloudProvider, ProfileAiChoice } from '../../../shared/cloudAi.ts';

export type * from '../../../shared/types.ts';
export type { CloudKeyFrom, HouseholdAi, ProfileAi, ProfileAiChoice } from '../../../shared/cloudAi.ts';

/** The request argument: optional for a route with nothing to send */
type Args<K extends ApiRoute> = object extends ApiRequest<K> ? [req?: ApiRequest<K>] : [req: ApiRequest<K>];

/** Called when a call finds nobody signed in (AUTH_MODE=household: the session ended): the sign-in screen comes back */
let onSignInNeeded: (() => void) | undefined;
export const whenSignInNeeded = (callback: (() => void) | undefined) => {
  onSignInNeeded = callback;
};


/** A request that failed: the plain sentence (the message), and the error as it came for «Dettagli tecnici» */
export class ApiFailure extends Error {
  readonly detail: string | undefined;
  /** The answer's code (404: what was asked for isn't there) */
  readonly status: number | undefined;
  constructor(message: string, detail?: string, status?: number) {
    super(message);
    this.detail = detail;
    this.status = status;
  }
}

const noAnswer = () => new Error('Job Radar non risponde: forse si sta riavviando o il computer è spento. Riprova tra poco.');

/** One API call, by its key in ApiRoutes: path parameters filled in, query string and JSON body when it has them */
async function call<K extends ApiRoute>(route: K, ...[req]: Args<K>): Promise<ApiReply<K>> {
  const { params, query, body } = (req ?? {}) as {
    params?: Record<string, string>; query?: Record<string, string | number | undefined>; body?: unknown;
  };
  const [method, pattern] = route.split(' ') as [string, string];
  let path = pattern.replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(params![name]!));
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined) search.set(k, String(v));
  if (query) path += `?${search}`;
  const headers = new Headers();
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  let res: Response;
  try {
    res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    // "Failed to fetch": the server is off, restarting, or the network is down
    throw noAnswer();
  }
  const answer = await res.json().catch(() => {
    // The connection fell half-way: a good answer taken for an empty one would leave the page blank
    if (res.ok) throw noAnswer();
    return {};
  });
  if (!res.ok) {
    const error = answer as Partial<ApiError>;
    if (error.signIn) onSignInNeeded?.();
    throw new ApiFailure(error.error ?? `Job Radar ha risposto con un errore (${res.status}): riprova tra poco.`, error.detail, res.status);
  }
  return answer as ApiReply<K>;
}

/** A job's path parameters */
const job = (m: Match) => ({ profileId: m.profileId, jobId: m.jobId });

export const api = {
  profiles: () => call('GET /api/profiles'),
  saveProfile: (p: Profile) => call('PUT /api/profiles/:id', { params: { id: p.id }, body: p }),
  rescore: (id: string) => call('POST /api/profiles/:id/rescore', { params: { id } }),
  deleteProfile: (id: string) => call('DELETE /api/profiles/:id', { params: { id } }),
  /** The home's exact point, placed by the person, with a new address or not (no lookup) */
  pinHome: (id: string, at: { lat: number; lon: number }, address?: string) =>
    call('PUT /api/profiles/:id/home-point', { params: { id }, body: { lat: at.lat, lon: at.lon, address } }),
  createProfile: (body: ApiBody<'POST /api/profiles'>) => call('POST /api/profiles', { body }),
  /** PDF CV as base64; answers with how many characters of text were read from it */
  uploadCv: (id: string, fileName: string, data: string) => call('POST /api/profiles/:id/cv', { params: { id }, body: { fileName, data } }),
  removeCv: (id: string, file: string) => call('POST /api/profiles/:id/cv/remove', { params: { id }, body: { file } }),
  photo: (id: string, query: { cv?: '1' } = {}) => call('GET /api/profiles/:id/photo', { params: { id }, query }),
  savePhoto: (id: string, jpeg: string) => call('PUT /api/profiles/:id/photo', { params: { id }, body: { jpeg } }),
  removePhoto: (id: string) => call('DELETE /api/profiles/:id/photo', { params: { id } }),
  settings: () => call('GET /api/settings'),
  telegramChats: () => call('GET /api/telegram/chats'),
  telegramLink: (id: string) => call('POST /api/profiles/:id/telegram-link', { params: { id } }),
  saveSettings: (body: SettingsUpdate) => call('PUT /api/settings', { body }),
  models: () => call('GET /api/models'),
  downloadModel: (id: string) => call('POST /api/models/download', { body: { id } }),
  cancelDownload: () => call('POST /api/models/cancel'),
  selectModel: (id: string) => call('POST /api/models/select', { body: { id } }),
  removeModel: (id: string) => call('POST /api/models/remove', { body: { id } }),
  useOwnAi: () => call('POST /api/models/own'),
  turnAiOff: () => call('POST /api/models/off'),
  transitFeeds: () => call('GET /api/transit/feeds'),
  transitCatalog: () => call('GET /api/transit/catalog'),
  chooseTransitFeeds: (ids: string[]) => call('PUT /api/transit/feeds', { body: { ids } }),
  refreshTransitFeeds: () => call('POST /api/transit/feeds/refresh'),
  stopTransitFeeds: () => call('DELETE /api/transit/feeds'),
  /** Districts and nearby towns of the profile's town (OpenStreetMap, cached on the server) */
  areas: (profile: string) => call('GET /api/areas', { query: { profile } }),
  /** Adds a posting by hand (text and/or link); answers with its card and what was checked */
  addJob: (id: string, body: ApiBody<'POST /api/profiles/:id/jobs'>) => call('POST /api/profiles/:id/jobs', { params: { id }, body }),
  /** Has the local AI write a cover letter for this job (can take a minute) */
  cvDoc: (id: string) => call('GET /api/profiles/:id/cv-doc', { params: { id } }),
  saveCvDoc: (id: string, body: CvDoc) => call('PUT /api/profiles/:id/cv-doc', { params: { id }, body }),
  cvFromCv: (id: string) => call('POST /api/profiles/:id/cv-doc/from-cv', { params: { id } }),
  career: (id: string) => call('GET /api/profiles/:id/career', { params: { id } }),
  tellCareer: (id: string) => call('POST /api/profiles/:id/career/comment', { params: { id } }),
  saveCareer: (id: string, body: Career) => call('PUT /api/profiles/:id/career', { params: { id }, body }),
  cvForJob: (m: Match) => call('POST /api/matches/:profileId/:jobId/cv', { params: job(m) }),
  writeInterview: (m: Match) => call('POST /api/matches/:profileId/:jobId/interview', { params: job(m) }),
  sendInterview: (m: Match) => call('POST /api/matches/:profileId/:jobId/interview/telegram', { params: job(m) }),
  writeLetter: (m: Match, body: LetterStyle) => call('POST /api/matches/:profileId/:jobId/letter', { params: job(m), body }),
  saveLetter: (m: Match, body: ApiBody<'PUT /api/matches/:profileId/:jobId/letter'>) =>
    call('PUT /api/matches/:profileId/:jobId/letter', { params: job(m), body }),
  /** Saved jobs, applications and "Da vedere", whole */
  matches: (profile: string) => call('GET /api/matches', { query: { profile } }),
  /** One page of an archive list with the list's filters, or of a search in any list (limit 0: only how many there are) */
  archive: (profile: string, { query, quick, ...q }: {
    bucket: Bucket; sort: ListSort; track: string; place: string; maxKm: number; query: string;
    mode: string; country: string; lang: string; quick: readonly QuickFilter[]; offset: number; limit: number;
  }) => call('GET /api/matches/archive', { query: { profile, ...q, q: query, quick: quick.join(',') } }),
  /** One match with the full description */
  match: (profileId: string, jobId: string) => call('GET /api/matches/:profileId/:jobId', { params: { profileId, jobId } }),
  setState: (m: Match, userState: UserState) => call('PATCH /api/matches/:profileId/:jobId', { params: job(m), body: { userState } }),
  /** «Ti piace?»: stars and why (stars null: why a hidden posting was hidden) */
  rate: (m: Match, body: ApiBody<'PUT /api/matches/:profileId/:jobId/rating'>) =>
    call('PUT /api/matches/:profileId/:jobId/rating', { params: job(m), body }),
  unrate: (m: Match) => call('DELETE /api/matches/:profileId/:jobId/rating', { params: job(m) }),
  /** «Cosa l'AI ha imparato dai tuoi voti»: read, corrected, started over */
  taste: (id: string) => call('GET /api/profiles/:id/taste', { params: { id } }),
  saveTaste: (id: string, body: TasteSummary) => call('PUT /api/profiles/:id/taste', { params: { id }, body }),
  resetTaste: (id: string) => call('DELETE /api/profiles/:id/taste', { params: { id } }),
  hasFromCv: (id: string) => call('GET /api/profiles/:id/has-from-cv', { params: { id } }),
  profileAi: (id: string) => call('GET /api/profiles/:id/ai', { params: { id } }),
  chooseCloudAi: (id: string, body: ProfileAiChoice) => call('PUT /api/profiles/:id/ai', { params: { id }, body }),
  useLocalAi: (id: string) => call('DELETE /api/profiles/:id/ai', { params: { id } }),
  /** The monthly limit of the profile's own key, in dollars (null: none) */
  setAiLimit: (id: string, monthly: number | null) => call('PUT /api/profiles/:id/ai/limit', { params: { id }, body: { monthly } }),
  /** Impostazioni → «AI su internet»: the household's keys, one for each company, and the profiles that may use them (admins) */
  householdAi: () => call('GET /api/household-ai'),
  saveHouseholdKey: (provider: CloudProvider, key: string) => call('PUT /api/household-ai', { body: { provider, key } }),
  removeHouseholdKey: (provider: CloudProvider) => call('DELETE /api/household-ai/:provider', { params: { provider } }),
  grantHouseholdKey: (profileId: string, granted: boolean) =>
    call('PUT /api/household-ai/profiles/:profileId', { params: { profileId }, body: { granted } }),
  /** The monthly limit on a profile's use of the household's keys, in dollars (null: none) */
  householdLimit: (profileId: string, monthlyLimit: number | null) =>
    call('PUT /api/household-ai/profiles/:profileId', { params: { profileId }, body: { monthlyLimit } }),
  /** Date, stage and notes of an application */
  setApplication: (m: Match, body: ApiBody<'PUT /api/matches/:profileId/:jobId/application'>) =>
    call('PUT /api/matches/:profileId/:jobId/application', { params: job(m), body }),
  /** The next interview of a saved posting or an application (`at` '': none any more) */
  setInterview: (m: Match, body: ApiBody<'PUT /api/matches/:profileId/:jobId/application/interview'>) =>
    call('PUT /api/matches/:profileId/:jobId/application/interview', { params: job(m), body }),
  /** Under the nudge to follow up: «Ho sollecitato» (done) or «Ricordamelo tra 4 giorni» (later); after an interview «Aspetto risposta» (waiting) */
  followUp: (m: Match, action: 'done' | 'later' | 'waiting') => call('POST /api/matches/:profileId/:jobId/follow-up', { params: job(m), body: { action } }),
  /** Bus itineraries home → work and back (computed on the server, on this PC) */
  route: (m: Match, q: { day: TransitDay; start: string; end: string; interview?: '1' }) =>
    call('GET /api/route', { query: { profile: m.profileId, job: m.jobId, ...q } }),
  /** Workplace address typed by the user ('' removes it) */
  setWorkplace: (m: Match, address: string) => call('PUT /api/matches/:profileId/:jobId/workplace', { params: job(m), body: { address } }),
  /** «Posizione sbagliata?» (the right address, if any, is saved with setWorkplace after it) */
  reportPlace: (m: Match, body: PlaceReportInput) => call('POST /api/matches/:profileId/:jobId/place-report', { params: job(m), body }),
  /** Stato: how the distances stand, and the open reports */
  placeCheck: () => call('GET /api/place-reports'),
  closePlaceReport: (id: number) => call('PUT /api/place-reports/:id', { params: { id: String(id) }, body: { closed: true } }),
  /** The bell in the header (#262): the signed-in person's rows, and marking them read (all of them without ids) */
  notifications: () => call('GET /api/notifications'),
  readNotifications: (ids?: number[]) => call('POST /api/notifications/read', { body: ids ? { ids } : {} }),
  status: () => call('GET /api/status'),
  /** «Controlla adesso» (#261): GitHub asked now; the answer is the section's state */
  checkUpdate: () => call('POST /api/update/check'),
  installUpdate: () => call('POST /api/update/install'),
  desktopAutostart: (startsWithComputer: boolean) => call('PUT /api/desktop', { body: { startsWithComputer } }),
  quitDesktop: () => call('POST /api/desktop/quit'),
  /** «Dal telefono» in the desktop app: Job Radar restarts with it on (this password, or the one set before) or off */
  desktopPhone: (on: boolean, password?: string) => call('PUT /api/desktop/phone', { body: { on, password } }),
  /** «Più persone in casa» in the desktop app: Job Radar restarts with sign-in by name and PIN, or without */
  desktopHousehold: (on: boolean) => call('PUT /api/desktop/household', { body: { on } }),
  openDesktopFolder: (folder: DesktopFolder) => call('POST /api/desktop/open', { body: { folder } }),
  poll: (source?: SourceId) => call('POST /api/poll', { body: { source } }),
  companyRefreshPlan: () => call('GET /api/companies/refresh'),
  startCompanyRefresh: (scope: CompanyRefreshScope) => call('POST /api/companies/refresh', { body: { scope } }),
  resend: (profileId: string, opts: Omit<ApiBody<'POST /api/telegram/resend'>, 'profileId'> = {}) =>
    call('POST /api/telegram/resend', { body: { profileId, ...opts } }),
  testTelegram: (profileId: string, jobId?: string) => call('POST /api/telegram/test', { body: { profileId, jobId } }),
  // Signing in (AUTH_MODE=household) and «Persone»
  auth: () => call('GET /api/auth'),
  /** Another device: the household's password gives the names */
  people: (password: string) => call('POST /api/auth/people', { body: { password } }),
  signIn: (body: ApiBody<'POST /api/auth/sign-in'>) => call('POST /api/auth/sign-in', { body }),
  firstUser: (body: ApiBody<'POST /api/auth/first-user'>) => call('POST /api/auth/first-user', { body }),
  signOut: () => call('POST /api/auth/sign-out'),
  setPin: (body: ApiBody<'PUT /api/auth/pin'>) => call('PUT /api/auth/pin', { body }),
  users: () => call('GET /api/users'),
  addUser: (body: ApiBody<'POST /api/users'>) => call('POST /api/users', { body }),
  updateUser: (id: string, body: ApiBody<'PUT /api/users/:id'>) => call('PUT /api/users/:id', { params: { id }, body }),
  removeUser: (id: string) => call('DELETE /api/users/:id', { params: { id } }),
  setOwner: (profileId: string, userId: string | null) => call('PUT /api/profiles/:id/owner', { params: { id: profileId }, body: { userId } }),
};
