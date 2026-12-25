import type {
  Activity, AppSettings, Application, AreaPlaces, ArchivePage, AuthState, Bucket, Career, CompanyRefreshPlan,
  CompanyRefreshScope, CoverLetter, CvDoc, CvExperience, CvForJob, CvPicture, DesktopFolder, Interview, InterviewPrep, Household, NotificationList, LetterStyle, ListSort, Match, MatchList, ModelsState, Person, PersonDetail, PersonToPick, PlaceCheck, PlaceReportInput,
  PollResult, PollSkip, Profile, RatingReason, Requirement, RouteResult, SettingsUpdate, SourceId, Status, Taste, TasteSummary, TelegramChat, TransitDay,
  TransitFeed, TransitFeedsState,
  UpdateInstall, UpdateStatus, UserRole, UserState,
} from './types.ts';
import type { CloudKeyFrom, CloudProvider, HouseholdAi, ProfileAi, ProfileAiChoice } from './cloudAi.ts';

// ---- The JSON API ---------------------------------------------------------------------------------------------

/**
 * Every JSON call of the API, keyed by "METHOD /path" as the server registers it (`:name` parts are path
 * parameters): the query string and the body the web sends, and the reply when it works. The server types its
 * handlers with ServerRoute (routes/*.ts), the web calls them by key (apps/web/src/api.ts), so a change on one side
 * fails the typecheck on the other. Every failure answers ApiError with a 4xx or 5xx code.
 */
export interface ApiRoutes {
  // Profiles (routes/profiles.ts, career.ts, cloudAi.ts, telegram.ts)
  'GET /api/profiles': { reply: Profile[] };
  /** A new profile from the few things asked when creating it */
  'POST /api/profiles': { body: { name: string; town: string; queries: string[] }; reply: Profile };
  /**
   * A new search town (location.searchWhere) becomes an accepted zone and the area's name. searchStarted: the sources
   * were asked at once (new searches); skipped: the ones that were not, and why
   */
  'PUT /api/profiles/:id': {
    body: Profile;
    reply: Profile & { searchStarted: boolean; skipped: PollSkip[]; homeWarning?: string };
  };
  'DELETE /api/profiles/:id': { reply: { ok: true } };
  /**
   * The home's exact point, placed by the person (their phone's position or pasted coordinates) instead of the one
   * the address lookup found; movedMeters: how far it moved (null: there was none). address: a new home address saved
   * with it, not looked up; with no address at all, the coordinates stand for it
   */
  'PUT /api/profiles/:id/home-point': { body: { lat: number; lon: number; address?: string }; reply: { profile: Profile; movedMeters: number | null } };
  /** A link that makes a private chat with the bot this profile's (one use, valid for an hour) */
  'POST /api/profiles/:id/telegram-link': { reply: { url: string; expiresAt: string } };
  /** A PDF CV as base64; chars: how many characters of text were read from it */
  'POST /api/profiles/:id/cv': { body: { fileName: string; data: string }; reply: { profile: Profile; file: string; chars: number } };
  'POST /api/profiles/:id/cv/remove': { body: { file: string }; reply: Profile };
  /** Every job of the profile scored again: how many */
  'POST /api/profiles/:id/rescore': { reply: { count: number } };
  /** A posting added by hand (text and/or link; a link only for a profile with no AI): its card and what was checked */
  'POST /api/profiles/:id/jobs': { body: { text: string; url: string }; reply: { match: Match; notes: string[] } };
  /** Districts and nearby towns of the profile's town */
  'GET /api/areas': { query: { profile: string }; reply: AreaPlaces };
  /** «Cosa l'AI ha imparato dai tuoi voti» */
  'GET /api/profiles/:id/taste': { reply: Taste };
  /** The summary as the user corrected it (every list empty: nothing learned) */
  'PUT /api/profiles/:id/taste': { body: TasteSummary; reply: Taste };
  /** «Ricomincia da zero»: the summary goes and the ratings given so far stop counting (their stars stay) */
  'DELETE /api/profiles/:id/taste': { reply: Taste };
  /** «Suggerisci dal CV» in «Cosa hai»: the licences and certificates the CVs name, read with fixed rules (no AI) */
  'GET /api/profiles/:id/has-from-cv': { reply: { found: Requirement[] } };
  /** «Il tuo CV» (#264): the CV as fields, null until saved once */
  'GET /api/profiles/:id/cv-doc': { reply: { doc: CvDoc | null } };
  /**
   * Saved as sent (checked and trimmed: shared/cv.ts cleanCv), unless it changed since it was read (updatedAt: 409).
   * `read`: it is the one the AI reads, as no uploaded CV has text
   */
  'PUT /api/profiles/:id/cv-doc': { body: CvDoc; reply: { doc: CvDoc; read: boolean } };
  /** «Compila dal CV»: the fields filled by the profile's AI from the uploaded CV, not saved (can take a minute) */
  'POST /api/profiles/:id/cv-doc/from-cv': { reply: { doc: CvDoc } };
  /** «La mia carriera» (#338): the pay as the person wrote it, and the jobs of «Il tuo CV», those hidden in it too */
  'GET /api/profiles/:id/career': { reply: { career: Career; jobs: CvExperience[]; localAi: boolean } };
  /** Saved as sent, unless it changed since it was read (updatedAt: 409): a pay that doesn't fit is left out (shared/career.ts cleanCareer), and each has its job's name */
  'PUT /api/profiles/:id/career': { body: Career; reply: { career: Career } };
  /** Two or three sentences on how the pay grew, by an AI at home only (`localAi`, else 503); not saved (can take a minute) */
  'POST /api/profiles/:id/career/comment': { reply: { text: string } };
  /** The profile's photo (a data: address); fromCv: with cv=1 and no photo, the pictures of its CVs that could be one */
  'GET /api/profiles/:id/photo': { query: { cv?: '1' }; reply: { photo: string | null; fromCv: CvPicture[] } };
  /** jpeg: base64 of a square JPEG (PHOTO in shared/rules.ts); it is kept without its hidden data */
  'PUT /api/profiles/:id/photo': { body: { jpeg: string }; reply: { photo: string } };
  'DELETE /api/profiles/:id/photo': { reply: { photo: null } };
  /** «Quale AI usa»: the AI on this computer (cloud null) or on the internet, and what its calls cost (never the key) */
  'GET /api/profiles/:id/ai': { reply: ProfileAi };
  /**
   * The AI on the internet for the profile: a new key is checked with the provider, then kept sealed; or the
   * household's key, when an admin lets the profile use it
   */
  'PUT /api/profiles/:id/ai': { body: ProfileAiChoice; reply: ProfileAi };
  /** Back to the AI on this computer: its own key is deleted (the household's stays) */
  'DELETE /api/profiles/:id/ai': { reply: ProfileAi };
  /**
   * The monthly spending limit of the profile's own key, in dollars (null: none); it stays when the profile goes
   * back to the AI on this computer. With the household's key the admin's limit applies (below)
   */
  'PUT /api/profiles/:id/ai/limit': { body: { monthly: number | null }; reply: ProfileAi };
  /** Impostazioni → «AI su internet» (admins only): the household's keys (never themselves) and every profile's leave */
  'GET /api/household-ai': { reply: HouseholdAi };
  /** A company's household key (Anthropic's or DeepSeek's), checked with it, then kept sealed; it replaces the one before */
  'PUT /api/household-ai': { body: { provider: CloudProvider; key: string }; reply: HouseholdAi };
  /** A company's household key deleted: the profiles that used it go back to the AI on this computer */
  'DELETE /api/household-ai/:provider': { reply: HouseholdAi };
  /**
   * Let a profile use the household's keys, or no longer (admins only, any profile): then it goes back to the AI on
   * this computer. `monthlyLimit`: the most its use of them may cost a month, in dollars (null: no limit), for a
   * profile with the leave
   */
  'PUT /api/household-ai/profiles/:profileId': { body: { granted?: boolean; monthlyLimit?: number | null }; reply: HouseholdAi };

  // Jobs (routes/matches.ts)
  /** No profile: the first one */
  'GET /api/matches': { query: { profile?: string }; reply: MatchList };
  /** One page of an archive list, or of what the header's search finds in any list (limit 0: only the counts) */
  'GET /api/matches/archive': {
    query: {
      profile: string; bucket: Bucket; sort: ListSort; track: string; place: string; maxKm: number;
      /** Words to look for, in the posting's text too: the ones with them in the title, the company or the place come first */
      q: string;
      /** «Come si lavora» (#223): a ModeFilter; left out or unknown, any (the same for the next two) */
      mode?: string;
      /** «Paese»: a CountryFilter */
      country?: string;
      /** «Lingue»: a LanguageFilter */
      lang?: string;
      /** The quick filters on, comma-separated */
      quick: string;
      offset: number; limit: number;
    };
    reply: ArchivePage;
  };
  /** One job with the full description */
  'GET /api/matches/:profileId/:jobId': { reply: Match };
  'PATCH /api/matches/:profileId/:jobId': { body: { userState: UserState }; reply: Match };
  /** «Ti piace?»: 1 to 5 stars and why (stars null: only why a hidden posting was hidden) */
  'PUT /api/matches/:profileId/:jobId/rating': { body: { stars: number | null; reasons: RatingReason[]; note: string }; reply: Match };
  /** The stars taken back (a hidden posting still counts as a weak low rating) */
  'DELETE /api/matches/:profileId/:jobId/rating': { reply: Match };
  /** Written by the profile's AI (can take a minute) */
  'POST /api/matches/:profileId/:jobId/letter': { body: LetterStyle; reply: CoverLetter };
  'PUT /api/matches/:profileId/:jobId/letter': { body: Pick<CoverLetter, 'subject' | 'email' | 'message'>; reply: CoverLetter };
  /** «CV per questo annuncio» (#264): the saved CV in the order the profile's AI picked for the posting, not saved */
  'POST /api/matches/:profileId/:jobId/cv': { reply: CvForJob };
  /** «Preparati al colloquio»: the likely questions, written by the profile's AI (can take a minute), kept with the job */
  'POST /api/matches/:profileId/:jobId/interview': { reply: InterviewPrep };
  /** «Preparati al colloquio» sent to the profile's Telegram chat */
  'POST /api/matches/:profileId/:jobId/interview/telegram': { reply: { ok: true } };
  /** Only what changes: the rest stays as it is */
  'PUT /api/matches/:profileId/:jobId/application': { body: Partial<Pick<Application, 'at' | 'stage' | 'notes'>>; reply: Match };
  /**
   * The next interview (#377): a saved posting becomes an application, and one that is past stays in the notes. `at` as
   * it was typed, in Job Radar's time zone («2026-12-09T10:00»); '' takes it away
   */
  'PUT /api/matches/:profileId/:jobId/application/interview': { body: Pick<Interview, 'at' | 'mode' | 'where'>; reply: Match };
  /**
   * Under the nudge to follow up an application: «Ho sollecitato» (done: the next nudge after the profile's follow-up
   * days again) or «Ricordamelo tra 4 giorni» (later); after an interview, «Aspetto risposta» (waiting: a nudge after
   * the follow-up days). Telegram's reminder waits as long.
   */
  'POST /api/matches/:profileId/:jobId/follow-up': { body: { action: 'done' | 'later' | 'waiting' }; reply: Match };
  /** The workplace's address typed by the user ('' removes it) */
  'PUT /api/matches/:profileId/:jobId/workplace': { body: { address: string }; reply: Match };
  /**
   * «Posizione sbagliata?»: stored here with what the card showed, for Stato (a new report of a job with one open adds
   * to it). The right address, if given, is saved as the workplace with the call above.
   */
  'POST /api/matches/:profileId/:jobId/place-report': { body: PlaceReportInput; reply: { ok: true } };
  /**
   * Bus itineraries home → work and back; the day and times default to the profile's commute. interview=1: to the
   * interview's own address, when it has one, with only the lines that run by its day
   */
  'GET /api/route': {
    query: { profile: string; job: string; day?: TransitDay; start?: string; end?: string; interview?: '1' };
    reply: RouteResult;
  };

  // Impostazioni (routes/settings.ts, transit.ts)
  'GET /api/settings': { reply: AppSettings };
  'PUT /api/settings': { body: SettingsUpdate; reply: AppSettings };
  'GET /api/companies/refresh': { reply: CompanyRefreshPlan };
  /** started: how many companies are searched again */
  'POST /api/companies/refresh': { body: { scope: CompanyRefreshScope }; reply: { started: number } };
  'GET /api/models': { reply: ModelsState };
  'POST /api/models/download': { body: { id: string }; reply: ModelsState };
  'POST /api/models/cancel': { reply: ModelsState };
  'POST /api/models/select': { body: { id: string }; reply: ModelsState };
  'POST /api/models/remove': { body: { id: string }; reply: ModelsState };
  'POST /api/models/own': { reply: ModelsState };
  /** «Vai avanti senza punteggi»: the AI on this computer is off until a model is chosen again */
  'POST /api/models/off': { reply: ModelsState };
  /** Impostazioni → «Autobus»: the timetable in use, the feeds chosen and the last import */
  'GET /api/transit/feeds': { reply: TransitFeedsState };
  /**
   * The feeds whose area covers a profile's home, from the Mobility Database's catalogue (downloaded whole and
   * filtered here: the home's position isn't sent)
   */
  'GET /api/transit/catalog': { reply: { feeds: TransitFeed[] } };
  /** Use these feeds: downloaded and read in the background, replacing the timetable in use */
  'PUT /api/transit/feeds': { body: { ids: string[] }; reply: TransitFeedsState };
  /** Check the chosen feeds for a new version now, and read them again (the homes may have changed) */
  'POST /api/transit/feeds/refresh': { reply: TransitFeedsState };
  /** Stop using the chosen feeds: their files and the timetable made from them are deleted */
  'DELETE /api/transit/feeds': { reply: TransitFeedsState };

  // Telegram (routes/telegram.ts)
  'GET /api/telegram/chats': { reply: TelegramChat[] };
  /** A test message, or one job's alert */
  'POST /api/telegram/test': { body: { profileId: string; jobId?: string }; reply: { ok: true } };
  /** One job, or the best ones of the last `days` days, sent again: how many go out, how many were still there */
  'POST /api/telegram/resend': {
    body: { profileId: string; jobId?: string; days?: number; limit?: number };
    reply: { count: number; alreadyThere: number };
  };

  // The bell in the header (#262; routes/notifications.ts)
  /** The newest first, the signed-in person's own: their profiles', and the updates and problems for whoever manages Job Radar */
  'GET /api/notifications': { reply: NotificationList };
  /** Marked as read: these, or every one the person sees when `ids` is missing */
  'POST /api/notifications/read': { body: { ids?: number[] }; reply: NotificationList };

  // «Stato» (routes/status.ts)
  'GET /api/status': { reply: Status };
  /** «Controlla adesso» (#261): GitHub is asked for the latest release now, at most once a minute (409 with the check off) */
  'POST /api/update/check': { reply: UpdateStatus };
  /** «Aggiorna ora»: the desktop app updates itself and starts again (409 for other kinds of install) */
  'POST /api/update/install': { reply: UpdateStatus };
  /** The desktop app starts with the computer or not (#163): asked of the app; the change comes as the `status` event (409 for other installs) */
  'PUT /api/desktop': { body: { startsWithComputer: boolean }; reply: { ok: true } };
  /** «Spegni Job Radar» in the desktop app: the app quits, its server with it (only from this computer; 409 for other installs) */
  'POST /api/desktop/quit': { reply: { ok: true } };
  /**
   * «Dal telefono» in the desktop app: opens Job Radar to the home network with a password (none: the one set before),
   * or closes it; the app's .env is written and Job Radar restarts (only from this computer; 400 for a password it
   * can't take; 409 for other installs)
   */
  'PUT /api/desktop/phone': { body: { on: boolean; password?: string }; reply: { restarting: true } };
  /**
   * «Più persone in casa» in the desktop app: each person signs in with their name and PIN, or nobody does again; the
   * app's .env is written and Job Radar restarts (only from this computer; 409 for other installs)
   */
  'PUT /api/desktop/household': { body: { on: boolean }; reply: { restarting: true } };
  /** «Apri la cartella dei dati» or «… delle copie» in the desktop app: the app shows it (only from this computer; 409 for other installs) */
  'POST /api/desktop/open': { body: { folder: DesktopFolder }; reply: { ok: true } };
  /** A search started by hand: one source, or every one that is on */
  'POST /api/poll': { body: { source?: SourceId }; reply: PollResult };
  /** How the distances stand and the open «Posizione sbagliata?» reports, of every profile (admins only) */
  'GET /api/place-reports': { reply: PlaceCheck };
  /** A report looked at: closed, deleted PLACE_REPORT_KEPT_DAYS later */
  'PUT /api/place-reports/:id': { body: { closed: true }; reply: { ok: true } };

  // Signing in, AUTH_MODE=household (routes/auth.ts); the other routes need someone signed in
  /** Who is signed in, and what the sign-in screen asks */
  'GET /api/auth': { reply: AuthState };
  /** Another device: the household's password (UI_PASSWORD) gives the names to choose from */
  'POST /api/auth/people': { body: { password: string }; reply: PersonToPick[] };
  /** password: the household's, from another device; pin: the person's, if they have one. Sets the session cookie */
  'POST /api/auth/sign-in': { body: { userId: string; pin?: string; password?: string }; reply: AuthState };
  /** The first person, an admin, from this computer only: the profiles that exist become theirs */
  'POST /api/auth/first-user': { body: { name: string; pin?: string }; reply: AuthState };
  'POST /api/auth/sign-out': { reply: AuthState };
  /** One's own PIN set, changed or removed (null), the current one first; the person's other devices sign in again */
  'PUT /api/auth/pin': { body: { current?: string; pin: string | null }; reply: Person };
  /** «Persone» (admins only): everyone with the profiles that are theirs, and every profile's name */
  'GET /api/users': { reply: Household };
  'POST /api/users': { body: { name: string; role: UserRole }; reply: PersonDetail };
  /** clearPin: a forgotten PIN taken away (the person sets a new one); the last admin stays one */
  'PUT /api/users/:id': { body: { name?: string; role?: UserRole; clearPin?: boolean }; reply: PersonDetail };
  /** Their sessions end, their profiles become nobody's and use the AI on this computer (the last admin can't be removed) */
  'DELETE /api/users/:id': { reply: { ok: true } };
  /** Whose a profile is (admins only; null: nobody's) */
  /**
   * aiOff: the profile used the AI on the internet and went back to the AI on this computer, as the new person didn't
   * choose it: with its own key ('own', the previous person's, deleted) or the household's
   */
  'PUT /api/profiles/:id/owner': { body: { userId: string | null }; reply: { ok: true; aiOff?: CloudKeyFrom } };
}

export type ApiRoute = keyof ApiRoutes;

/** What a failed call answers, in Italian for the UI */
export interface ApiError {
  /** What went wrong, in plain words (Italian) */
  error: string;
  /** The error as it came (the AI's, Telegram's): behind «Dettagli tecnici», for whoever reports it */
  detail?: string;
  /** AUTH_MODE=household: nobody is signed in (or the session ended): the sign-in screen comes back */
  signIn?: true;
}

/** The names of a route's path parameters (`:profileId`, `:jobId`) */
type ParamName<K extends string> =
  K extends `${string}:${infer Name}/${infer Rest}` ? Name | ParamName<Rest> : K extends `${string}:${infer Name}` ? Name : never;

export type ApiParams<K extends ApiRoute> = { [N in ParamName<K>]: string };

export type ApiReply<K extends ApiRoute> = ApiRoutes[K]['reply'];

export type ApiBody<K extends ApiRoute> = ApiRoutes[K] extends { body: infer B } ? B : never;

export type ApiQuery<K extends ApiRoute> = ApiRoutes[K] extends { query: infer Q } ? Q : never;

/** What the web passes to call a route: its path parameters, query string and body, the ones it has */
export type ApiRequest<K extends ApiRoute> =
  Omit<ApiRoutes[K], 'reply'> & ([ParamName<K>] extends [never] ? unknown : { params: ApiParams<K> });

/** A JSON body as it reaches the server: any field may be missing or of another type until the route checks it */
type Unchecked<T> = { [P in keyof T]?: unknown } | undefined;

/**
 * Fastify's route generics for one route (app.get<ServerRoute<'GET /api/status'>>(...)): the reply by status code,
 * the query string as strings and the body unchecked (the route validates both), the path parameters as given.
 */
export type ServerRoute<K extends ApiRoute> = {
  Params: ApiParams<K>;
  Querystring: [ApiQuery<K>] extends [never] ? unknown : { [P in keyof ApiQuery<K>]?: string };
  Body: [ApiBody<K>] extends [never] ? unknown : Unchecked<ApiBody<K>>;
  Reply: { 200: ApiReply<K>; '4xx': ApiError; '5xx': ApiError };
};

/** GET /api/export.csv: the saved jobs and applications as a CSV file (a download link, not a JSON call) */
export interface ExportQuery {
  profile: string;
  /** "saved,applied" (the default), or one of the two */
  states?: string;
}

/** GET /api/interview.ics: the next interview of a posting as a calendar file (a download link, not a JSON call) */
export interface InterviewFileQuery {
  profile: string;
  job: string;
}

// ---- Live updates ---------------------------------------------------------------------------------------------

// The server's live updates (/api/events, Server-Sent Events): each event's name and its data. The server sends
// them with broadcast() (apps/server/src/events.ts), the web listens with onServerEvent() (hooks/useLiveData.ts).

export interface ServerEvents {
  /** One job of a profile changed (null: it is gone) */
  match: Match | null;
  /** New or changed jobs: the list is loaded again, for this profile only, or for any without an id */
  jobs: { profileId?: string };
  /** The background work, for the status icon in the header; also the first message on a new connection */
  activity: Activity;
  /** Something «Stato» shows changed: the AI's queue size when given, else the status is loaded again */
  status: { pending?: number };
  /** A profile's ratings or what the AI learned from them changed: «Cosa l'AI ha imparato dai tuoi voti» is loaded again */
  taste: { profileId: string };
  /** A profile was saved, from any page or from Telegram: the profiles are loaded again, and an open Profilo keeps only its own edits */
  profile: { profileId: string };
  /** How «Aggiorna ora» goes in the desktop app (the header's updates panel, and Stato → Aggiornamenti) */
  update: UpdateInstall;
  /** The bell's list changed (#262), for a profile's people only, or for everyone without an id */
  notifications: { profileId?: string };
}

export type ServerEvent = keyof ServerEvents;

/** One event as it is sent */
export type ServerMessage = { [K in ServerEvent]: { type: K; data: ServerEvents[K] } }[ServerEvent];

/** Listen to one of the server's events, with its data parsed and typed (an EventSource, in the browser) */
export function onServerEvent<K extends ServerEvent>(
  source: { addEventListener(type: string, listener: (e: { data: string }) => void): void },
  type: K,
  listener: (data: ServerEvents[K]) => void,
): void {
  source.addEventListener(type, (e) => listener(JSON.parse(e.data) as ServerEvents[K]));
}
