# API

The web UI talks to the server over a small JSON API on the same address as the page
(`http://127.0.0.1:4317/api/…`), plus one Server-Sent Events stream for live updates. Nothing else uses it: it is
not a public API and may change in any release. The tables below are **generated** from
[`shared/api.ts`](../shared/api.ts) and [`apps/server/src/routes/`](../apps/server/src/routes) by `npm run docs`;
`npm test` fails when they fall behind.

## How it fits together

- **One list of routes.** `ApiRoutes` in `shared/api.ts` keys every JSON call by `"METHOD /path"` (`:name` parts
  are path parameters) with its query string, its body and its reply. The server types each handler with
  `ServerRoute<'METHOD /path'>` (`apps/server/src/routes/*.ts`) and the web calls it by the same key
  (`api('METHOD /path', …)` in `apps/web/src/api.ts`), so a change on one side fails the typecheck on the other.
- **Types.** The reply and body types (`Profile`, `Match`, `Status`…) are in [`shared/types.ts`](../shared/types.ts).
- **Errors.** A failed call answers `ApiError` (`{ "error": "…" }`, in plain Italian for the UI) with a 4xx or 5xx
  code; when the cause is someone else's error (the AI's, Telegram's), `detail` carries it as it came, and the page
  folds it under «Dettagli tecnici» (`plainError.ts`). An unknown `/api/…` path answers 404.
- **Validation.** The query string arrives as strings and the body unchecked: each route checks them itself.
- **Bodies.** Writes take JSON only, up to Fastify's default 1 MB; a CV upload (base64 PDF) and a posting added by
  hand (256 KB) set their own limits.
- **Access** ([`access.ts`](../apps/server/src/access.ts), [SECURITY.md](../SECURITY.md)): the `Host` header must
  be a name this computer answers to (against DNS rebinding); writes need a JSON body and, when the browser sends
  an `Origin`, this app's own; this computer's browser opening a loopback name needs no password (with the desktop
  app, only its window, which shows the launch's secret in the `jr_local` cookie), every other client uses HTTP
  Basic auth with `UI_PASSWORD`, with a lockout after repeated wrong passwords. With
  `AUTH_MODE=household` there is no Basic auth: every route but the sign-in screen's needs the session cookie
  (401 with `signIn: true` without it), the household's password goes in the sign-in body from other devices, and
  settings, models, the employers' refresh, `POST /api/poll`, `/api/users`, a profile's owner, the desktop app's
  `/api/desktop` and Stato's `/api/place-reports` (every profile's: the reports are sent to admins) answer 403 to
  members (`ADMIN_ROUTES` in `access.ts`). `POST /api/desktop/quit` and `POST /api/desktop/open` also answer 403 to other
  devices: from a phone nobody could start the app again, nor see the folder open. Each person reaches only their own profiles (admins also nobody's): a route
  that names a profile (`/api/profiles/:id…`, `:profileId`, `?profile=`, a body's `profileId`) answers 404 for
  someone else's, as for one that doesn't exist (`profileHook` in `tenancy.ts`); `GET /api/profiles` lists only
  theirs, `GET /api/status` leaves Stato's technical parts empty for members and lists only their own profiles
  without an AI (`llm.noAi`), and `/api/events` sends each page only
  the events about its person's profiles. A new route that names a profile some other way must check it itself:
  `test/tenancy.test.ts` lists every route and fails on one it doesn't know.
- **Side effects.** `POST /api/poll` searches the sources now, `POST /api/telegram/test` and `/resend` write to a
  real Telegram channel, and `POST /api/profiles/:id/rescore` queues every job of a profile on the AI again. Don't
  call them just to try something.

### Adding or changing a route

1. Add or change its entry in `ApiRoutes` (`shared/api.ts`), with a JSDoc line when the name doesn't say it all.
2. Register it in the matching `apps/server/src/routes/*.ts` with `app.<method><ServerRoute<'…'>>('…', …)`, checking
   the query and body.
3. Call it from the web with `api('…', …)`.
4. Add a test (`apps/server/test/routes.test.ts`, `web-api.test.ts`), then `npm run docs`.

## JSON routes

<!-- generated:api-routes (npm run docs: edit ApiRoutes in shared/api.ts, not these tables) -->

### Profiles (routes/profiles.ts, career.ts, cloudAi.ts, telegram.ts)

| Route | Query | Body | Reply | Notes |
|---|---|---|---|---|
| `GET /api/profiles` | — | — | `Profile[]` | — |
| `POST /api/profiles` | — | `name: string; town: string; queries: string[]` | `Profile` | A new profile from the few things asked when creating it |
| `PUT /api/profiles/:id` | — | `Profile` | `Profile & { searchStarted: boolean; skipped: PollSkip[]; homeWarning?: string }` | A new search town (location.searchWhere) becomes an accepted zone and the area's name. searchStarted: the sources were asked at once (new searches); skipped: the ones that were not, and why |
| `DELETE /api/profiles/:id` | — | — | `{ ok: true }` | — |
| `PUT /api/profiles/:id/home-point` | — | `lat: number; lon: number; address?: string` | `{ profile: Profile; movedMeters: number \| null }` | The home's exact point, placed by the person (their phone's position or pasted coordinates) instead of the one the address lookup found; movedMeters: how far it moved (null: there was none). address: a new home address saved with it, not looked up; with no address at all, the coordinates stand for it |
| `POST /api/profiles/:id/telegram-link` | — | — | `{ url: string; expiresAt: string }` | A link that makes a private chat with the bot this profile's (one use, valid for an hour) |
| `POST /api/profiles/:id/cv` | — | `fileName: string; data: string` | `{ profile: Profile; file: string; chars: number }` | A PDF CV as base64; chars: how many characters of text were read from it |
| `POST /api/profiles/:id/cv/remove` | — | `file: string` | `Profile` | — |
| `POST /api/profiles/:id/rescore` | — | — | `{ count: number }` | Every job of the profile scored again: how many |
| `POST /api/profiles/:id/jobs` | — | `text: string; url: string` | `{ match: Match; notes: string[] }` | A posting added by hand (text and/or link; a link only for a profile with no AI): its card and what was checked |
| `GET /api/areas` | `profile: string` | — | `AreaPlaces` | Districts and nearby towns of the profile's town |
| `GET /api/profiles/:id/taste` | — | — | `Taste` | «Cosa l'AI ha imparato dai tuoi voti» |
| `PUT /api/profiles/:id/taste` | — | `TasteSummary` | `Taste` | The summary as the user corrected it (every list empty: nothing learned) |
| `DELETE /api/profiles/:id/taste` | — | — | `Taste` | «Ricomincia da zero»: the summary goes and the ratings given so far stop counting (their stars stay) |
| `GET /api/profiles/:id/has-from-cv` | — | — | `{ found: Requirement[] }` | «Suggerisci dal CV» in «Cosa hai»: the licences and certificates the CVs name, read with fixed rules (no AI) |
| `GET /api/profiles/:id/cv-doc` | — | — | `{ doc: CvDoc \| null }` | «Il tuo CV» (#264): the CV as fields, null until saved once |
| `PUT /api/profiles/:id/cv-doc` | — | `CvDoc` | `{ doc: CvDoc; read: boolean }` | Saved as sent (checked and trimmed: shared/cv.ts cleanCv), unless it changed since it was read (updatedAt: 409). `read`: it is the one the AI reads, as no uploaded CV has text |
| `POST /api/profiles/:id/cv-doc/from-cv` | — | — | `{ doc: CvDoc }` | «Compila dal CV»: the fields filled by the profile's AI from the uploaded CV, not saved (can take a minute) |
| `GET /api/profiles/:id/career` | — | — | `{ career: Career; jobs: CvExperience[]; localAi: boolean }` | «La mia carriera» (#338): the pay as the person wrote it, and the jobs of «Il tuo CV», those hidden in it too |
| `PUT /api/profiles/:id/career` | — | `Career` | `{ career: Career }` | Saved as sent, unless it changed since it was read (updatedAt: 409): a pay that doesn't fit is left out (shared/career.ts cleanCareer), and each has its job's name |
| `POST /api/profiles/:id/career/comment` | — | — | `{ text: string }` | Two or three sentences on how the pay grew, by an AI at home only (`localAi`, else 503); not saved (can take a minute) |
| `GET /api/profiles/:id/photo` | `cv?: '1'` | — | `{ photo: string \| null; fromCv: CvPicture[] }` | The profile's photo (a data: address); fromCv: with cv=1 and no photo, the pictures of its CVs that could be one |
| `PUT /api/profiles/:id/photo` | — | `jpeg: string` | `{ photo: string }` | jpeg: base64 of a square JPEG (PHOTO in shared/rules.ts); it is kept without its hidden data |
| `DELETE /api/profiles/:id/photo` | — | — | `{ photo: null }` | — |
| `GET /api/profiles/:id/ai` | — | — | `ProfileAi` | «Quale AI usa»: the AI on this computer (cloud null) or on the internet, and what its calls cost (never the key) |
| `PUT /api/profiles/:id/ai` | — | `ProfileAiChoice` | `ProfileAi` | The AI on the internet for the profile: a new key is checked with the provider, then kept sealed; or the household's key, when an admin lets the profile use it |
| `DELETE /api/profiles/:id/ai` | — | — | `ProfileAi` | Back to the AI on this computer: its own key is deleted (the household's stays) |
| `PUT /api/profiles/:id/ai/limit` | — | `monthly: number \| null` | `ProfileAi` | The monthly spending limit of the profile's own key, in dollars (null: none); it stays when the profile goes back to the AI on this computer. With the household's key the admin's limit applies (below) |
| `GET /api/household-ai` | — | — | `HouseholdAi` | Impostazioni → «AI su internet» (admins only): the household's keys (never themselves) and every profile's leave |
| `PUT /api/household-ai` | — | `provider: CloudProvider; key: string` | `HouseholdAi` | A company's household key (Anthropic's or DeepSeek's), checked with it, then kept sealed; it replaces the one before |
| `DELETE /api/household-ai/:provider` | — | — | `HouseholdAi` | A company's household key deleted: the profiles that used it go back to the AI on this computer |
| `PUT /api/household-ai/profiles/:profileId` | — | `granted?: boolean; monthlyLimit?: number \| null` | `HouseholdAi` | Let a profile use the household's keys, or no longer (admins only, any profile): then it goes back to the AI on this computer. `monthlyLimit`: the most its use of them may cost a month, in dollars (null: no limit), for a profile with the leave |

### Jobs (routes/matches.ts)

| Route | Query | Body | Reply | Notes |
|---|---|---|---|---|
| `GET /api/matches` | `profile?: string` | — | `MatchList` | No profile: the first one |
| `GET /api/matches/archive` | `profile: string; bucket: Bucket; sort: ListSort; track: string; place: string; maxKm: number; q: string; mode?: string; country?: string; lang?: string; quick: string; offset: number; limit: number` | — | `ArchivePage` | One page of an archive list, or of what the header's search finds in any list (limit 0: only the counts). `q`: Words to look for, in the posting's text too: the ones with them in the title, the company or the place come first. `mode`: «Come si lavora» (#223): a ModeFilter; left out or unknown, any (the same for the next two). `country`: «Paese»: a CountryFilter. `lang`: «Lingue»: a LanguageFilter. `quick`: The quick filters on, comma-separated |
| `GET /api/matches/:profileId/:jobId` | — | — | `Match` | One job with the full description |
| `PATCH /api/matches/:profileId/:jobId` | — | `userState: UserState` | `Match` | — |
| `PUT /api/matches/:profileId/:jobId/rating` | — | `stars: number \| null; reasons: RatingReason[]; note: string` | `Match` | «Ti piace?»: 1 to 5 stars and why (stars null: only why a hidden posting was hidden) |
| `DELETE /api/matches/:profileId/:jobId/rating` | — | — | `Match` | The stars taken back (a hidden posting still counts as a weak low rating) |
| `POST /api/matches/:profileId/:jobId/letter` | — | `LetterStyle` | `CoverLetter` | Written by the profile's AI (can take a minute) |
| `PUT /api/matches/:profileId/:jobId/letter` | — | `Pick<CoverLetter, 'subject' \| 'email' \| 'message'>` | `CoverLetter` | — |
| `POST /api/matches/:profileId/:jobId/cv` | — | — | `CvForJob` | «CV per questo annuncio» (#264): the saved CV in the order the profile's AI picked for the posting, not saved |
| `POST /api/matches/:profileId/:jobId/interview` | — | — | `InterviewPrep` | «Preparati al colloquio»: the likely questions, written by the profile's AI (can take a minute), kept with the job |
| `POST /api/matches/:profileId/:jobId/interview/telegram` | — | — | `{ ok: true }` | «Preparati al colloquio» sent to the profile's Telegram chat |
| `PUT /api/matches/:profileId/:jobId/application` | — | `Partial<Pick<Application, 'at' \| 'stage' \| 'notes'>>` | `Match` | Only what changes: the rest stays as it is |
| `PUT /api/matches/:profileId/:jobId/application/interview` | — | `Pick<Interview, 'at' \| 'mode' \| 'where'>` | `Match` | The next interview (#377): a saved posting becomes an application, and one that is past stays in the notes. `at` as it was typed, in Job Radar's time zone («2026-12-09T10:00»); '' takes it away |
| `POST /api/matches/:profileId/:jobId/follow-up` | — | `action: 'done' \| 'later' \| 'waiting'` | `Match` | Under the nudge to follow up an application: «Ho sollecitato» (done: the next nudge after the profile's follow-up days again) or «Ricordamelo tra 4 giorni» (later); after an interview, «Aspetto risposta» (waiting: a nudge after the follow-up days). Telegram's reminder waits as long. |
| `PUT /api/matches/:profileId/:jobId/workplace` | — | `address: string` | `Match` | The workplace's address typed by the user ('' removes it) |
| `POST /api/matches/:profileId/:jobId/place-report` | — | `PlaceReportInput` | `{ ok: true }` | «Posizione sbagliata?»: stored here with what the card showed, for Stato (a new report of a job with one open adds to it). The right address, if given, is saved as the workplace with the call above. |
| `GET /api/route` | `profile: string; job: string; day?: TransitDay; start?: string; end?: string; interview?: '1'` | — | `RouteResult` | Bus itineraries home → work and back; the day and times default to the profile's commute. interview=1: to the interview's own address, when it has one, with only the lines that run by its day |

### Impostazioni (routes/settings.ts, transit.ts)

| Route | Query | Body | Reply | Notes |
|---|---|---|---|---|
| `GET /api/settings` | — | — | `AppSettings` | — |
| `PUT /api/settings` | — | `SettingsUpdate` | `AppSettings` | — |
| `GET /api/companies/refresh` | — | — | `CompanyRefreshPlan` | — |
| `POST /api/companies/refresh` | — | `scope: CompanyRefreshScope` | `{ started: number }` | started: how many companies are searched again |
| `GET /api/models` | — | — | `ModelsState` | — |
| `POST /api/models/download` | — | `id: string` | `ModelsState` | — |
| `POST /api/models/cancel` | — | — | `ModelsState` | — |
| `POST /api/models/select` | — | `id: string` | `ModelsState` | — |
| `POST /api/models/remove` | — | `id: string` | `ModelsState` | — |
| `POST /api/models/own` | — | — | `ModelsState` | — |
| `POST /api/models/off` | — | — | `ModelsState` | «Vai avanti senza punteggi»: the AI on this computer is off until a model is chosen again |
| `GET /api/transit/feeds` | — | — | `TransitFeedsState` | Impostazioni → «Autobus»: the timetable in use, the feeds chosen and the last import |
| `GET /api/transit/catalog` | — | — | `{ feeds: TransitFeed[] }` | The feeds whose area covers a profile's home, from the Mobility Database's catalogue (downloaded whole and filtered here: the home's position isn't sent) |
| `PUT /api/transit/feeds` | — | `ids: string[]` | `TransitFeedsState` | Use these feeds: downloaded and read in the background, replacing the timetable in use |
| `POST /api/transit/feeds/refresh` | — | — | `TransitFeedsState` | Check the chosen feeds for a new version now, and read them again (the homes may have changed) |
| `DELETE /api/transit/feeds` | — | — | `TransitFeedsState` | Stop using the chosen feeds: their files and the timetable made from them are deleted |

### Telegram (routes/telegram.ts)

| Route | Query | Body | Reply | Notes |
|---|---|---|---|---|
| `GET /api/telegram/chats` | — | — | `TelegramChat[]` | — |
| `POST /api/telegram/test` | — | `profileId: string; jobId?: string` | `{ ok: true }` | A test message, or one job's alert |
| `POST /api/telegram/resend` | — | `profileId: string; jobId?: string; days?: number; limit?: number` | `{ count: number; alreadyThere: number }` | One job, or the best ones of the last `days` days, sent again: how many go out, how many were still there |

### The bell in the header (#262; routes/notifications.ts)

| Route | Query | Body | Reply | Notes |
|---|---|---|---|---|
| `GET /api/notifications` | — | — | `NotificationList` | The newest first, the signed-in person's own: their profiles', and the updates and problems for whoever manages Job Radar |
| `POST /api/notifications/read` | — | `ids?: number[]` | `NotificationList` | Marked as read: these, or every one the person sees when `ids` is missing |

### «Stato» (routes/status.ts)

| Route | Query | Body | Reply | Notes |
|---|---|---|---|---|
| `GET /api/status` | — | — | `Status` | — |
| `POST /api/update/check` | — | — | `UpdateStatus` | «Controlla adesso» (#261): GitHub is asked for the latest release now, at most once a minute (409 with the check off) |
| `POST /api/update/install` | — | — | `UpdateStatus` | «Aggiorna ora»: the desktop app updates itself and starts again (409 for other kinds of install) |
| `PUT /api/desktop` | — | `startsWithComputer: boolean` | `{ ok: true }` | The desktop app starts with the computer or not (#163): asked of the app; the change comes as the `status` event (409 for other installs) |
| `POST /api/desktop/quit` | — | — | `{ ok: true }` | «Spegni Job Radar» in the desktop app: the app quits, its server with it (only from this computer; 409 for other installs) |
| `PUT /api/desktop/phone` | — | `on: boolean; password?: string` | `{ restarting: true }` | «Dal telefono» in the desktop app: opens Job Radar to the home network with a password (none: the one set before), or closes it; the app's .env is written and Job Radar restarts (only from this computer; 400 for a password it can't take; 409 for other installs) |
| `PUT /api/desktop/household` | — | `on: boolean` | `{ restarting: true }` | «Più persone in casa» in the desktop app: each person signs in with their name and PIN, or nobody does again; the app's .env is written and Job Radar restarts (only from this computer; 409 for other installs) |
| `POST /api/desktop/open` | — | `folder: DesktopFolder` | `{ ok: true }` | «Apri la cartella dei dati» or «… delle copie» in the desktop app: the app shows it (only from this computer; 409 for other installs) |
| `POST /api/poll` | — | `source?: SourceId` | `PollResult` | A search started by hand: one source, or every one that is on |
| `GET /api/place-reports` | — | — | `PlaceCheck` | How the distances stand and the open «Posizione sbagliata?» reports, of every profile (admins only) |
| `PUT /api/place-reports/:id` | — | `closed: true` | `{ ok: true }` | A report looked at: closed, deleted PLACE_REPORT_KEPT_DAYS later |

### Signing in, AUTH_MODE=household (routes/auth.ts); the other routes need someone signed in

| Route | Query | Body | Reply | Notes |
|---|---|---|---|---|
| `GET /api/auth` | — | — | `AuthState` | Who is signed in, and what the sign-in screen asks |
| `POST /api/auth/people` | — | `password: string` | `PersonToPick[]` | Another device: the household's password (UI_PASSWORD) gives the names to choose from |
| `POST /api/auth/sign-in` | — | `userId: string; pin?: string; password?: string` | `AuthState` | password: the household's, from another device; pin: the person's, if they have one. Sets the session cookie |
| `POST /api/auth/first-user` | — | `name: string; pin?: string` | `AuthState` | The first person, an admin, from this computer only: the profiles that exist become theirs |
| `POST /api/auth/sign-out` | — | — | `AuthState` | — |
| `PUT /api/auth/pin` | — | `current?: string; pin: string \| null` | `Person` | One's own PIN set, changed or removed (null), the current one first; the person's other devices sign in again |
| `GET /api/users` | — | — | `Household` | «Persone» (admins only): everyone with the profiles that are theirs, and every profile's name |
| `POST /api/users` | — | `name: string; role: UserRole` | `PersonDetail` | — |
| `PUT /api/users/:id` | — | `name?: string; role?: UserRole; clearPin?: boolean` | `PersonDetail` | clearPin: a forgotten PIN taken away (the person sets a new one); the last admin stays one |
| `DELETE /api/users/:id` | — | — | `{ ok: true }` | Their sessions end, their profiles become nobody's and use the AI on this computer (the last admin can't be removed) |
| `PUT /api/profiles/:id/owner` | — | `userId: string \| null` | `{ ok: true; aiOff?: CloudKeyFrom }` | aiOff: the profile used the AI on the internet and went back to the AI on this computer, as the new person didn't choose it: with its own key ('own', the previous person's, deleted) or the household's |

<!-- end generated:api-routes -->

## Other routes

Registered by the server but not JSON calls, so not in `ApiRoutes`. `GET /api/export.csv?profile=<id>&states=saved,applied`
answers a CSV file (semicolons and a UTF-8 BOM, for Excel in Italian; its query is `ExportQuery` in `shared/api.ts`),
`GET /api/interview.ics?profile=<id>&job=<jobId>` the next interview for a calendar (`InterviewFileQuery`).
Every path outside `/api/` serves the built web UI (`apps/web/dist`), falling back to `index.html`.

<!-- generated:api-other-routes (npm run docs: from apps/server/src/routes/*.ts) -->

| Route | File | Notes |
|---|---|---|
| `GET /api/export.csv` | [`routes/matches.ts`](../apps/server/src/routes/matches.ts) | Saved jobs and applications as a CSV download (?states=saved,applied) |
| `GET /api/interview.ics` | [`routes/matches.ts`](../apps/server/src/routes/matches.ts) | The next interview as a file for the person's calendar (a download link, as the CSV) |
| `GET /api/events` | [`routes/status.ts`](../apps/server/src/routes/status.ts) | The live updates (Server-Sent Events, events.ts): the events and their data are ServerEvents in shared/api.ts |

<!-- end generated:api-other-routes -->

## Live events

`GET /api/events` is a Server-Sent Events stream: the page opens one `EventSource` for its whole life
(`apps/web/src/hooks/useLiveData.ts`) and listens with `onServerEvent()`; the server sends with `broadcast()`
(`apps/server/src/events.ts`). Each event's name and data are `ServerEvents` in `shared/api.ts`. A new connection
first gets an `activity` event, so the status icon in the header is right before anything changes. With
`AUTH_MODE=household` an event about a profile (`match`, `jobs` with an id, `taste`, `profile`) goes only to the
pages of the people who see that profile, checked at each event; `activity` and `status` go to everyone (they
carry no names), and the stream closes once its session has ended.

<!-- generated:api-events (npm run docs: edit ServerEvents in shared/api.ts) -->

| Event | Data | When |
|---|---|---|
| `match` | `Match \| null` | One job of a profile changed (null: it is gone) |
| `jobs` | `{ profileId?: string }` | New or changed jobs: the list is loaded again, for this profile only, or for any without an id |
| `activity` | `Activity` | The background work, for the status icon in the header; also the first message on a new connection |
| `status` | `{ pending?: number }` | Something «Stato» shows changed: the AI's queue size when given, else the status is loaded again |
| `taste` | `{ profileId: string }` | A profile's ratings or what the AI learned from them changed: «Cosa l'AI ha imparato dai tuoi voti» is loaded again |
| `profile` | `{ profileId: string }` | A profile was saved, from any page or from Telegram: the profiles are loaded again, and an open Profilo keeps only its own edits |
| `update` | `UpdateInstall` | How «Aggiorna ora» goes in the desktop app (the header's updates panel, and Stato → Aggiornamenti) |
| `notifications` | `{ profileId?: string }` | The bell's list changed (#262), for a profile's people only, or for everyone without an id |

<!-- end generated:api-events -->
