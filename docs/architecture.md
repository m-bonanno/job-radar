# Architecture

How Job Radar is put together: the pipeline a posting goes through, the background loops that drive it, and a
map of the code. For the tables see [Data model](data-model.md), for the calls between page and server [API](api.md).

```
sources (Jooble, freehire, Adzuna, ClicLavoro Veneto and LinkedIn APIs or pages, jobs added by hand)
        │  polled, deduplicated
        ▼
   SQLite database ──► rule filters (areas, words to avoid, language, remote abroad)
        │                     │
        │                     ▼
        │            local LLM (llama.cpp): score, reasons, roles, trust;
        │            pay, contract, CCNL, perks read from the posting;
        │            fixed rules on top (anonymous postings, text aimed at the AI)
        ▼                     ▼
   web UI (React + Vite)            Telegram Bot API (optional)
   live list, profile, CV, models   alerts or a daily summary, buttons,
   applications and follow-ups      reminders, weekly summary, health warnings
```

- Node 24 runs the TypeScript server directly (type stripping, no build); Fastify, `node:sqlite`. Only erasable
  TypeScript syntax: no enums, namespaces or parameter properties.
- Web UI: React + Vite, plain CSS with tokens on ViraUI's theme and controls (below), live updates over Server-Sent Events.
- `shared/` holds the types and rules both apps use (labels, thresholds, pay estimates), imported by relative path.
- Everything runs on the user's computer; what leaves it is listed in [Privacy](privacy.md).

## The pipeline

1. **Poll** (`pollSource` in `pipeline.ts`). Each source is searched on its own timer, for every profile and every
   search word (local searches around the profile's town, plus remote ones when the profile wants remote work).
   The same search for two profiles is sent once per run. A source that asks to slow down (429, a pause it set) is
   asked nothing more in that run: the next one sends the searches left out.
2. **Store and deduplicate** (`db/jobs.ts`). A posting becomes a `jobs` row; a copy of one already stored (same
   title, company and town however they are written, for a staffing agency the same text too, or the same opening
   text under another name) points to the first with `duplicate_of`. Each profile gets a `matches` row for the job,
   `pending`. For a profile with no AI at all, which nothing will score, the distance of its new postings is worked out
   after the run, in the background (`distancesFor` in `workplace.ts`, #225).
3. **Filter** (`filters.ts`). The profile's rules: accepted and excluded places, words to avoid, the languages it
   leaves out (#260: `postingLanguage`, from the description's words), remote jobs abroad. A rejected match is `filtered`, with the rule and the word or place that decided it. Postings added by
   hand skip the filters. What the rules can tell from the title and place is decided before anything else.
4. **Details** (`processMatch`). When only a snippet is stored, the source is asked for the whole description
   (LinkedIn); the filters run again on it.
5. **Facts** (`facts.ts`). The AI reads pay, CCNL, contract, hours, experience, perks and the employer off the
   posting, once per job (they don't depend on the profile).
6. **Company check** (`company.ts`, `about.ts`). Who the employer is: OpenStreetMap, its website, Wikipedia, its
   other recent postings. Distance from home, to the stored workplace (`storedDistance` in `workplace.ts`).
7. **Judge** (`judge.ts`, `scorer.ts`). The local AI scores fit and trust with the evidence, then fixed rules the
   AI may not overrule are applied. A posting that fits gets a web search and a summary of its employer, and is
   judged once more if they change what the AI is told. See [Scoring](scoring.md).
8. **Alert** (`maybeNotify`, `telegram.ts`, `bot.ts`). A good enough match (score at least the profile's minimum,
   not «Sospetto») goes to Telegram: alone (at most 10 an hour to each chat, the rest counted in one message) or in the daily
   summary. A failed alert is retried. A profile with no AI at all gets its unscored postings only in the daily
   summary (`sendDigest`, [Scoring](scoring.md#without-any-ai)).
9. **Workplace** (`workplace.ts`). In the background, scored matches from 50 get their workplace placed and their
   bus time computed ([Transit](transit.md)). Below 50, only those whose precise distance may be wrong: placed by
   an older company lookup, or measured to a position no longer stored. A profile with no AI at all gets its
   unscored postings placed instead, nearest first, without the AI's reading of the posting's address (#230).

Every step sends live events, so open pages update at once ([API → Live events](api.md#live-events)).

## Background loops

`index.ts` starts the web server (`app.ts`, which `buildApp()` builds without any loop, so tests use `inject`),
then:

| Loop | Where | How often |
|---|---|---|
| Source polling | `startPolling` (`pipeline.ts`) | Per source: freehire hourly (`POLL_MINUTES`), Jooble every 4 hours (`JOOBLE_POLL_MINUTES`), LinkedIn hourly at most, ClicLavoro Veneto every 6 hours, Adzuna as its free limit allows or the slider says. Resumes from the last run after a restart; sources start staggered. A new profile is searched at once (`pollForNewProfile`); a run with no profile yet isn't recorded, so it doesn't put the first search off |
| Scorer | `runScorer` (`pipeline.ts`) | Continuously: the next pending match; idle, it reads the facts of older jobs, then sleeps a minute; with the AI down, checks every 30 s |
| Failed alerts and the hourly «Altri N» message | `sweepAlerts` (`pipeline.ts`) | Every 5 minutes |
| Daily maintenance | `startPruning` (`pipeline.ts`) | Checked hourly: daily backup of the database and profiles, clean-up of old rows, deleted profiles after 30 days; once a day, another try for the failed scores of recent postings still to see or saved (`retryFailedScores`) |
| Telegram buttons and commands | `pollButtons` (`bot.ts`) | Long polling (`getUpdates`): no public address needed; also while a private chat's link waits to be tapped |
| Interview reminders, daily summary and follow-up reminders | `runSchedules` (`bot.ts`) | Every 5 minutes |
| Health | `startHealth` (`health.ts`) | Every 15 minutes: problems, Telegram warnings, the off-period message, «radar fermo», weekly summary, the quiet-day line; after a time off or asleep a source that was working gets two hours to search before it counts as stopped |
| Workplaces and bus times | `startWorkplaces` (`workplace.ts`) | One lookup every 20 s, when the scorer is not busy; bus minutes worked out again where they changed, yielding between rows |
| Newer version | `startUpdateChecks` (`updates.ts`) | Hourly, from 3 minutes after the start: GitHub asked for the latest release a day after the last answer, 6 hours after none (off with `UPDATE_CHECK=false`); the weekly line about it goes with the health checks |
| Bus timetables | `startTransitFeeds` (`transit/feedImport.ts`) | Every 6 hours, from 2 minutes after the start, only with feeds chosen in Impostazioni → «Autobus»: asked for again once a week (only a newer version is downloaded; one that didn't answer, the next day) and read again; read again from the files kept here when a home moved, and the day after a line ends |
| Postings that closed | `startExpiryChecks` (`expiry.ts`) | Hourly, from 5 minutes after the start: freehire asked about at most 200 postings still in «Da vedere» or «Salvati», each at most once a day, ClicLavoro Veneto's pages read for at most 30 (when on), and Adzuna asked whether it still lists its postings in «Salvati» (at most 10 a day, with its keys); the closed ones and the ones past their last day to apply go to «Scaduti» |
| What the ratings taught | `startLearning` (`taste.ts`) | After every rating, and hourly for one that failed or waited: the summary written again every N ratings; the inbox follows it (only the taste question again, never an alert) at most once a day, at once after the user's own change; rated postings turned into numbers by the comparing model (`embeddings.ts`) |

At start it also applies the current rules to the jobs already found (`refilterMatches`, `requeueUnnamed`, `requeueMissing`).

### The AI's queue

Every request to the LLM waits in one queue in the app (`scorer.ts`): what a page waits for (a letter, a posting
added by hand, «Come arrivare») first, then the scoring of new postings, then background work (the summary of the
ratings, the taste question asked again of the inbox). `LLM_PARALLEL` (default 1) is how
many go at once: the server's slots (`-np`). The AI's progress for the bar is counted in rounds (`progress.ts`).
Requests for a profile that chose the AI on the internet wait in a queue of their own instead, two at a time, by the
same priorities ([Scoring](scoring.md#the-ai-on-the-internet-optional-per-profile)): the scorer skips the postings
of a profile whose AI can't answer now, and goes on with the others.

## Module map

### `apps/server/src`

| File | What |
|---|---|
| `index.ts` | Start: listens, then the background loops |
| `app.ts` | `buildApp()`: hooks, security headers, `routes/*.ts`, the built UI; no loops, so tests use `inject` |
| `compress.ts` | The API's answers of 1 KB or more compressed (brotli, else gzip) for the browsers that accept it, with Node's own zlib |
| `routes/` | The API by area: `profiles.ts`, `career.ts`, `cloudAi.ts` («Quale AI usa», the household's keys), `matches.ts`, `settings.ts`, `transit.ts` («Autobus»), `telegram.ts`, `status.ts`, `notifications.ts` (the bell), `auth.ts` ([API](api.md)) |
| `access.ts` | Host allowlist, CSRF checks (JSON body, `Origin`), LAN Basic auth with lockout; with `AUTH_MODE=household` the session check and the admin-only routes |
| `auth.ts` | Sign-in at home: PIN hashes (argon2id), the session cookie, what the sign-in screen asks |
| `tenancy.ts` | Signed in, each person reaches only their own profiles: the check of every route, the filtered lists, who each live event goes to, Stato for members |
| `config.ts` | `.env` and defaults; where the files are (`JOB_RADAR_HOME`, else the repository); the version (from `APP_VERSION` or the latest git tag) |
| `pipeline.ts` | Polling, the scorer loop, alerts, daily maintenance, what the status icon says |
| `progress.ts` | The AI's rounds, for the progress bar (pure) |
| `trial.ts`, `speed.ts` | How long the AI on this computer takes for a posting (#370): timed on an invented one, then on the real ones; the graphics card or the processor alone ([Scoring](scoring.md#the-time-it-takes)) |
| `status.ts` | What «Stato» shows |
| `health.ts` | Problems for Stato (in plain words, with the raw error and the button to where each is fixed), Telegram warnings, the off period, weekly summary |
| `notifications.ts` | The bell's rows (#262; kept by `db/notifications.ts`): a posting scored from the alert score (counted once, `matches.bell_at`), an application due a follow-up, an interview coming or just past, a new version, a problem starting and ending (from `health.ts`'s round) |
| `events.ts` | Server-Sent Events: `broadcast()` to every open page that may know (each person only about their own profiles) |
| `db.ts` | Re-exports `db/` |
| `db/connection.ts` | Opens the database, the copy before an upgrade |
| `db/migrations.ts` | The schema's numbered steps ([Data model](data-model.md#migrations)) |
| `db/jobs.ts`, `db/matches.ts` | Postings; a job for a profile (queue, score, state, application, alert) |
| `db/expiry.ts` | Whether postings are still open: the freehire, ClicLavoro Veneto and Adzuna postings to ask about, their answers (closed, still listed, no longer found), the move to «Scaduti» |
| `db/users.ts` | The `users` and `sessions` tables, and whose each profile is (`profiles.user_id`) |
| `db/profiles.ts` | The `profiles` and `cv_files` tables: a profile's JSON, the id it had as a file, the text read from its CVs |
| `db/career.ts` | The `career` table: the pay written in «La mia carriera» |
| `db/cloudAi.ts` | The `profile_ai` and `ai_usage` tables: a profile's AI on the internet (its sealed key, its problem) and the calls counted; the household's keys and leaves; the monthly limits (`ai_limits`, `household_ai_grants.monthly_limit`) |
| `db/ratings.ts` | «Ti piace?» ratings with a copy of the card, the rated postings most alike, the summary row, the scores the ratings move, how long ratings are kept, how often the scores agree with the stars |
| `db/matchView.ts` | The UI's `Match`, the lists and the archive page by page |
| `db/functions.ts` | The list rules of `shared/rules.ts` as SQL functions, so the archive filters as the UI does (`jr_work`: «Come si lavora», «Paese», «Lingue», from the card's tags) |
| `db/companies.ts`, `db/places.ts`, `db/workplace.ts` | Employers, places, workplaces and bus times |
| `db/placeReports.ts` | The «Posizione sbagliata?» reports: stored, listed, closed, cleaned up |
| `db/sources.ts`, `db/stats.ts` | Source runs; counts for health, Stato and the weekly summary |
| `db/settings.ts` | The `settings` table, with the registry of per-profile keys and per-period counters |
| `db/backups.ts`, `db/prune.ts`, `db/clock.ts` | Daily database copy; daily clean-up; times as stored |
| `scorer.ts` | The LLM client (OpenAI-compatible, JSON-schema output), the scoring prompt, `PROMPT_VERSION`, the queues, which AI a request goes to (`withProfileLlm`), the profiles with none (`withoutAi`), the taste question (`askTaste`) and its bounds (`applyTaste`) |
| `engine.ts` | The desktop app's own AI (#370): `llama-server` started, watched and stopped by this server; the computer's graphics card |
| `llmServer.ts` | Which AI server answers (Ollama by its `/api/version`, else OpenAI-compatible), and Ollama's own API: chat with the context set and thinking off; its models listed, downloaded and deleted |
| `cloudAi.ts` | A profile's AI on the internet (Claude or DeepSeek): where its requests go, whether they can go now (paused after a key error, or at the monthly spending limit), the calls and their cost, DeepSeek's credit (read and kept in memory) |
| `aiSpend.ts` | What the AI on the internet costs, told to whoever manages Job Radar: a profile at 80% of its monthly limit and at it, a DeepSeek key with little credit (Stato's problems, and the technical warnings chat once each), a key that stopped working |
| `claude.ts` | Claude through the official `@anthropic-ai/sdk`: the request (structured outputs, prompt cache, no reasoning pass where it can), its answer and errors, the key check |
| `deepseek.ts` | DeepSeek through its OpenAI-format API with `fetch`: the request (JSON mode, the schema in the instructions, no reasoning pass), the answer checked against the schema, errors and retries, the key check, the credit left on a key |
| `aiErrors.ts` | The AI's errors: passing (`LlmTransientError`) and the key's (`CloudKeyError`) |
| `plainError.ts` | A failed action in plain words for the reply (`failure`, `telegramPlain`), the error as it came in `detail` |
| `secretBox.ts` | Secrets sealed in the database (AES-256-GCM) by a key file in `private/` |
| `judge.ts` | Evidence + LLM + fixed rules (anonymous postings, apprenticeships, text aimed at the AI) = the fit; then what the ratings taught, under the rules (`tasteMove`) |
| `rater.ts` | Recognizes text in a posting aimed at an automatic rater |
| `taste.ts` | What the ratings taught: checks ratings, writes the summary with the AI (the user's own items kept), picks what the taste question reads (the examples by meaning when the comparing model is there), the inbox following it (`retaste`) |
| `facts.ts` | Pay, CCNL, contract, hours, perks read from the posting |
| `filters.ts` | The profile's rule filters |
| `workTags.ts` | A card's fixed tags (#212): how the job is done (the posting's facts, the source's «Da remoto»), Italy or abroad (from the place), the posting's language (as the SQL function `jr_lang`) |
| `postingLanguage.ts` | The language a posting is written in, from marker words (English, German, French, Spanish; null for Italian, a mix or a short text): the card's tag, the lists' filter and the profile's language rule (#260) |
| `company.ts` | Company check: OpenStreetMap, its other postings, the branch near a named place |
| `about.ts` | Who the employer is: website, Wikipedia, Brave, the AI's summary |
| `site.ts` | The employer's own domain from the posting's email or links, and the addresses its home page writes (no network) |
| `companyRefresh.ts` | Companies searched again on Brave from Impostazioni |
| `albo.ts` | `npm run albo:update`: the dated snapshot of the ministry's Albo informatico in `shared/agencies.ts`, by hand |
| `geo.ts` | Nominatim (cached, shared throttle: 1/s for what you wait for, one every 15 s in the background); the home's coordinates (how precise the lookup was, or a point placed by hand); distances |
| `areas.ts` | Districts and nearby towns (Overpass): of the profile's town, and around a job's own town |
| `workplace.ts` | Where the work is, for «Come arrivare», and the distance from home everywhere (scoring, restart, new home, a search for a profile with no AI) |
| `placeReports.ts` | «Posizione sbagliata?» reports with what the app used, and Stato's numbers on distances ([Transit](transit.md#when-a-place-is-wrong)) |
| `transit/` | Bus timetables (GTFS, PDF), stops and routing; the Mobility Database's catalogue (`feeds.ts`) and the chosen feeds' import and weekly check (`feedImport.ts`) ([Transit](transit.md)) |
| `sources/` | `jooble.ts`, `freehire.ts` (+ `freehire-map.ts`), `adzuna.ts`, `cliclavoro.ts` (+ `cliclavoro-map.ts`), `linkedin.ts` (+ `linkedin-map.ts`), `page.ts` for links added by hand, `http.ts` ([Sources](sources.md)) |
| `manual.ts` | Postings added by hand |
| `expiry.ts` | Postings no longer open: freehire asked, ClicLavoro Veneto's pages read and Adzuna's saved postings searched once a day, the last day to apply, the move to «Scaduti» and its Telegram buttons |
| `updates.ts` | Whether a newer Job Radar is out: GitHub's latest release once a day and on «Controlla adesso» (`checkNow`, at most once a minute), the «Aggiornamenti» panel with how to update this kind of install (`JOB_RADAR_PACKAGE`), the desktop app's «Aggiorna ora» (asked of its shell, which tells how it goes), a line once a week in the technical warnings chat (else in the weekly summary), a problem after a month behind |
| `desktop.ts` | The desktop app's settings in Impostazioni (#163): whether it starts with the computer, as its shell says on the server's input, and the asks to change that or to quit, on the server's output; «Dal telefono» and «Più persone in casa», which write the `.env` (`envFile.ts`: only its lines change, values quoted to read back the same) and ask the shell to start the server again |
| `fulltext.ts` | The posting's full text from its own page, when the source gave an excerpt |
| `net.ts` | `safeFetch`: public addresses only, checked again when connecting, for any URL taken from a posting; `loadPage`: a page's HTML inside the page reader, refused at once when it would take too long to search |
| `pages.ts`, `pageReader.ts` | Every web page from outside (employers' sites, postings, the sources without an API, Brave's snippets), read in a process of its own without keys or database, stopped after 20 s or 512 MB: `test/bundle.test.ts` checks that the server itself reads none. An employer's site that couldn't be read isn't opened again until a restart, nor for 30 days once its lookup is stored |
| `letter.ts` | Cover letters |
| `averages.ts` | `npm run averages:update`: Eurostat's prices and average pay for Italy in `shared/averages.ts`, by hand |
| `career.ts` | «Fatti raccontare la crescita dall'AI» (#338): the facts, in sentences worked out here, that an AI at home (`isHomeUrl` in `net.ts`) puts together; an answer with something else, or without the hours or the prices, is refused |
| `cvDoc.ts` | «Il tuo CV» (#264): the fields filled by the profile's AI from the uploaded CV, and the order for one posting (`cvForJob`) |
| `interview.ts` | «Preparati al colloquio» (#268): the likely questions by the profile's AI, and the sheet as a Telegram message; the words of an interview's reminders (#377) |
| `applications.ts` | Applications: the next interview as typed, its reminders and when each is due (`interviewDue`, #377), the follow-up reminders |
| `interviewButtons.ts` | «Colloquio fissato» on Telegram: the message that asks when, written again at each button (#377) |
| `telegram.ts`, `messages.ts`, `bot.ts`, `refs.ts` | Sending; message text and buttons (the stars included); buttons and /start, /stop via `getUpdates`, daily summary, follow-ups, resending; button data |
| `telegramLink.ts` | A profile's private chat with the bot: the one-time link, /start and /stop |
| `models.ts` | AI models downloaded from the app: llama-server's files in `models/` (a folder for a model in several parts), or Ollama's, and the optional comparing model (never the AI); while Ollama doesn't answer, the system it is to be installed on |
| `embeddings.ts`, `vectors.ts` | The comparing model: rated postings turned into numbers in the background, the posting being scored as a question, so the taste question's examples are the rated postings that say the same (#104); the numbers kept as BLOBs and compared by their angle |
| `settings.ts` | Keys and switches set in the UI (stored in the database; they win over `.env`) |
| `profiles.ts` | Profiles: validation, reading and writing them in the database, random ids, the CVs' text, deletion |
| `photo.ts` | A profile's photo (#337): the JPEG checked and its hidden data taken out |
| `pdf.ts`, `pdfWorker.ts` | A PDF's text and the pictures of its first page with pdf.js (through `unpdf`), for the CVs: no program to install, the same on every system. Read in a thread of its own, stopped after 20 s or 256 MB (its JavaScript memory and what pdf.js decodes outside it); its first 20 pages, a damaged page skipped; a PDF that can't be read is kept as no text |
| `profileImport.ts` | The profile files of older releases (`private/profiles/`) into the database, once, under random ids |
| `backups.ts` | Daily copy of the profiles and CVs |
| `export.ts` | Saved jobs and applications as CSV |
| `time.ts` | Local time (`TZ`) |
| `text.ts`, `log.ts`, `healthcheck.ts` | Text helpers (no side effects); logging; Docker's health check |

`apps/server/eval/` holds the scoring eval and the examples eval ([Scoring](scoring.md#the-eval)); `apps/server/demo/`
the demo on invented data (`run.ts`) and its answers as one file for the project's page (`record.ts`).

### `apps/web/src`

| Path | What |
|---|---|
| `main.tsx`, `App.tsx` | Start, the theme before the first paint; the header, which page each address opens (`lib/nav.ts`), leaving unsaved edits, and the screenshot view |
| `pages.ts` | The pages opened now and then (Impostazioni and Stato, Profilo, a new profile, «Primi passi»), in a file of their own that `App.tsx` asks for once the list is on screen, or at once when the address opens one (#317); `test/start.test.ts` keeps them out of the start |
| `api.ts` | `api('METHOD /path', …)`: every call by its key in `ApiRoutes` |
| `hooks/useLiveData.ts` | Profiles, matches and status, kept up to date by one `EventSource` |
| `hooks/` | `useAction` (one action at a time), `useArchive` (archive pages), `useReturnFocus`, `useMinute` (the page's clock: the lists and the header's counts move on together), `useLastInputKeyboard` (whether the last input was a key press: the undo toast takes the focus then), `useOpened` (whether a posting's page was opened from here: its card and the open posting ask «Hai mandato il CV?» together), `useCloudAi` (whether a profile uses an AI on the internet, for the privacy hints), `useOnboarding` («Primi passi» of the profile on screen, each step done or not: the box, the guide and the header share it), `useSystemNotifications` («Notifiche sul computer»: the bell's new rows as the system's notifications, #262) |
| `jobs/` | Annunci: list, toolbar, quick filters, cards (`JobCard.tsx`), the open posting (`Posting.tsx`, #313) and its parts: the facts and the employer (`PostingFacts.tsx`), its text, «Ti piace?» stars and reasons, «Come arrivare», «Posizione sbagliata?», applications, letters, the next interview (`NextInterview.tsx`, #377), «Preparati al colloquio» (`InterviewPanel.tsx`, printable on its own), «CV per questo annuncio» (`CvForJobPanel.tsx`), adding a posting |
| `profile/` | Profilo, in parts (`ProfileView.tsx`; every one stays mounted under one form, one shown beside the index): «Primi passi» after a new profile (`FirstSteps.tsx`), CVs, tracks, what the ratings taught, the home point, zones, travel and hours, words to exclude, «Cosa hai» (`HasSettings.tsx`), «Il tuo CV» (`CvBuilder.tsx`), Telegram (the one-time link to the bot, with its QR code: `TelegramLink.tsx`), which AI it uses (`CloudAiSettings.tsx`, its monthly limit and DeepSeek's credit: `AiSpendLimit.tsx`) |
| `career/` | «La mia carriera» (#338), a file of its own that `App.tsx` asks for when it is opened: only it has charts (`PayChart.tsx`, `Timeline.tsx`, `Average.tsx`), beside the list where the pay is written (`PayList.tsx`, `PayForm.tsx`) |
| `auth/` | Sign-in at home: `Root` (sign-in screen or the page), «Chi sei?», the menu under one's name, the PIN's window |
| `settings/` | The page behind the gear (`ManageView.tsx`: its subjects and Stato, in a `PageIndex`), the subjects of Impostazioni (`SettingsView.tsx`), «Fonti degli annunci» (`SourcesSettings.tsx`: a row for each source, #311), a key in one line or in its field (`SecretField.tsx`), «Persone», «AI su internet» (the household's keys), «Autobus» (`BusSettings.tsx`) and the desktop app's «App sul computer» (`DesktopApp.tsx`) included |
| `status/` | Stato (the «Posizione sbagliata?» reports and «Distanze e posizioni» included), the AI model, «Aggiornamenti» (`Updates.tsx`), and «Nuova versione» in the header (`UpdatesButton.tsx`: the same in a popover, #261) |
| `components/` | Shared pieces: the status icon with its ring and panel (`StatusButton.tsx`, #336), the search over every list (`SearchBox.tsx`, #336), a page in parts (`PageIndex.tsx`, for Impostazioni and Profilo: the index at the left, each entry with how it is going, the chosen one at the right; one at a time on a phone), the boxes, words and rows of Impostazioni, Stato and Profilo (`Section.tsx`, with `Steps.tsx`, `Toggle.tsx`, `LongText.tsx` and `NumbersTable.tsx`), popovers, explanations (`Tip.tsx`), icons, a posting's box with its score (`CardBox.tsx`, `ScoreRing.tsx`), facts in a row with a dot between them (`Dots.tsx`), the desktop app's window buttons (`WindowControls.tsx`), the question before going on (`ConfirmDialog.tsx`: unsaved edits, stopping Job Radar), the header's pages with their counts and the gear (`SectionNav.tsx`), the menu of the profiles (`ProfileMenu.tsx`), the bell (`NotificationsBell.tsx`, #262), how far a download is (`DownloadBar.tsx`), a QR code drawn in the page (`QrCode.tsx`, with `lib/qr.ts` and the qrcode-generator library), the CV as a sheet of paper in its two templates (`CvPreview.tsx`), printing one part of the page alone (`printOnly.ts`) |
| `lib/` | Logic kept out of the components so it can be tested: lists, filters, the names of the lists the search finds (`search.ts`; the server searches them all: `searcher` in `shared/rules.ts`), the status icon (`statusIcon.ts`: its look, name and ring, what is read out), which posting is open (`openPosting.ts`, #313), ratings, whether a posting is still open (`expiry.ts`), the home point, place reports, «Primi passi» (`onboarding.ts`: the steps, the box; `firstSteps.ts`: the guide), the new profile's form (`newProfile.ts`), the steps to install Ollama (`ollama.ts`), what the pay leaves once the trip to work is paid for (`tripCost.ts`, #267), the bell's rows (`notifications.ts`: where each leads, its note) and which become the computer's notifications (`systemNotifications.ts`), Stato's «Aggiornamenti» (`updates.ts`) and its other lines, each problem in one of them only (`statusPage.ts`), the index of Impostazioni, with how each subject is going (`managePage.ts`), its words that need more than a label (`settingsPage.ts`: where a key is set, what removing it costs, how each source is going, the bot's name, the phone's access, removing or promoting a person), the privacy hints that follow the profile's AI (`privacyHints.ts`), a card's fixed tags and the place next to them (`workTags.ts`), the interview's day on a card and the trip asked for it (`interview.ts`), the CV form's helpers (`cvForm.ts`), «Cosa hai» against what a posting asks (`requirements.ts`: the «Requisiti» row, the card's amber tag), «Autobus» (`transitFeeds.ts`), the desktop app's window (`desktopWindow.ts`), where the focus goes when a card, a chip, a suggestion or a CV leaves the screen (`a11y.ts`), sign-in, formatting, theme, the addresses of the pages, the lists, the posting open in them and the subjects of Impostazioni (`nav.ts`), Profilo's index (`profileTabs.ts`: which section is in which part, how each part is going, and its address, `#profilo/dove`) and its form (`profileForm.ts`: the bar at the bottom after a save, what keeps «Salva» from working, the plain words for the bus hours, the Telegram threshold, how often the AI learns and the languages «Lingua degli annunci» leaves out) |
| `styles/` | Plain CSS: `index.css` (the order of the layers and the files below), `boundary.css` and `viraui-theme.css` («ViraUI», below), `tokens.css` (colours, type, spacing and the layout's sizes: `--header-h`, `--content-w`, `--column-w`), `base.css`, `app.css` (what more than one page uses), then a sheet for each part of the app: `shell.css` (the header, the desktop app's window), `jobs.css`, `profile.css`, `manage.css` (Impostazioni and Stato, and the index Profilo has too), `start.css` («Primi passi», «Chi sei?»); the widths at which the page changes shape are in em, as ViraUI's: larger letters get the narrow screen's shape sooner (#322); `themes/`, one sheet for each of the eight themes («Themes», below) |

### `apps/web/site`

[The project's page](https://m-bonanno.github.io/job-radar/), on GitHub Pages: `npm run build:site` makes it
(`vite.site.config.ts`), `pages.yml` publishes it after each release.

| Path | What |
|---|---|
| `Page.tsx`, `installers.ts` | The presentation, and the latest release's file for the visitor's system |
| `demo.tsx`, `server.ts` | The app itself, whose calls to `/api` are answered in the browser from the recorded answers. A new route the demo should do goes in `server.ts`; the others answer 501 and say they need the app, in a plain note (`useAction.ts`). What would ask for the visitor's own data isn't shown there (`lib/demo.ts`) |
| `annuncio.tsx` | Where an invented posting's link leads |

The tests of both are in `apps/web/test`, run by `node --test` like the server's: no browser and no test libraries; a test
stubs the browser global it needs, and `tsx-loader.ts` renders a component to HTML (`manage-actions.test.ts` also presses
what one draws, with stand-ins for React's hooks).

### ViraUI

The whole app stands on [ViraUI](https://docs.viraui.dev) (#289): its tokens (`@viraui/foundation`: black on white, white
on black, Geist, until a theme sets them) and its buttons, toggles, titles, texts, links, menus, popovers,
accordions, sheets, badges, chips, switches, checkboxes, radios, text fields, groups of fields and folded parts
(`@viraui/react`, on Base UI). Both are npm
dependencies only, at an exact version: they are proprietary, not MIT, so nothing of their source or specs is copied here.

- **Layers** (`index.css`, the page's first import): ViraUI's reset and tokens, then the app's CSS, then ViraUI's
  components, then the few overrides, then the theme. `boundary.css` keeps the two apart: the reset is undone on the app's elements, and
  the app's rules on ViraUI's (every class of theirs starts with `viraui__`), so where a ViraUI button sits in a card or
  in the header is an override in `viraui-theme.css`, not a rule of the app's sheets.
- **Tokens**: `tokens.css` gives ViraUI's the app's roles (`--panel`, `--muted`, `--amber-text`…), and the app's own
  parts read those. Different from ViraUI's on purpose (`viraui-theme.css`): the edge of a field or a switch that is off
  at 3:1, 44px controls for a finger, and the primary button's text where the browser lacks `contrast-color()`.
- **Light and dark**: ViraUI reads `data-mode` on `<html>`, always `light` or `dark`. `lib/theme.ts` writes it, with the
  theme, before the first paint (the script holds it back: `vite.config.ts`) and again when the system changes under
  «Automatico».
- **Buttons**: `primary` is the one main action, `secondary` the others, `flat` the quiet ones, `destructive` what can't be
  undone. One that is off stays reachable from the keyboard (`aria-disabled`, not `disabled`). Their words wrap only on
  a small phone whose letters are set larger: keep them short and say where they lead in the hint under them, or the
  page gets wider than a phone's screen.
- **Small actions and links**: what is done on the spot («Cambia», «Togli», «Perché?») is a `Button` of size `s`, `secondary`.
  Another page of the app named in a sentence is a link with its own address (`components/PageLink.tsx`): it opens in a new
  tab too. ViraUI draws every link: no colour or underline of ours.
- **Switch, checkbox or toggle**: a `Switch` acts at once (Impostazioni, the bell); a choice that waits for «Salva»
  (Profilo) is a `Check` (`components/Check.tsx`: ViraUI's checkbox, named by its label alone, its explanation read after
  it); what narrows the list on screen is a `ToggleTextButton`, in a `ToggleGroup` with the others («Filtri», the quick
  filters).
- **Every page** has next to no styles of its own (#289): each part is a `Section` (a `Surface` with its `Title`; in
  the posting a `PostingPart` or a part of the `Accordion`; `Page` when it is the whole page, as the guide), what it says
  is `Words` or a `Hint` (no wider than 70 letters), what acts on it is at the end of its `Item`, fields that go
  together are a `Group`, side by side where there is room (`profile/Columns.tsx`), and what needs care, or is news over
  the page, is a `Notice` (`components/Section.tsx`). What only a screen reader says is an `SROnly`. Words over a
  paragraph's letters take their weight from `Strong`: a bare `<b>` doesn't show in ViraUI's. What is rarely wanted is a
  `Disclosure` (`components/Folded.tsx`), with `hiddenUntilFound`: the browser's own search still finds and opens it.
- **Fields**: a `Textfield` with its label and explanation, its unit at the end (`Unit`), `profile/NumberText.tsx` for a number
  with limits (put right once the field is left, never while it is typed), an `Autocomplete` where names are known
  (`profile/TermsPicker.tsx`), and `components/LongText.tsx` for a long text (ViraUI's `Textarea`, whose types don't give the
  text typed).
- **One of a few choices** in a row (`components/Segmented.tsx`) is a `ToggleGroup` in a frame: pressing the chosen one
  leaves it chosen.
- **Explanations** (`components/Tip.tsx`) are a `Popover` on words with a dotted underline: under the pointer, at a tap and
  with Enter. ViraUI's `Tooltip` doesn't open at a tap.
- **Questions** (`components/ConfirmDialog.tsx`) come from the bottom, on a computer too: a `Dialog.Sheet` with the focus on
  the safe answer.
- **The open posting** (#313) is drawn once, in a box that moves between the page, beside the list, and ViraUI's
  `Dialog.Sheet` in a narrow window: turning a tablet keeps what is being written. The address says which one is open,
  and which of the archive's lists: one that isn't in the list there is asked to the server and opened in the list it
  is in now. In the sheet it is a step of the browser's history, so «Indietro» closes it. What closes the sheet asks
  first when something isn't saved: `onOpenChange` cancels a change that isn't for it, such as Esc in the question over
  it.
- **Menus** (`components/Choice.tsx`) are ViraUI's `Select`, on a phone too: its label, its explanation and its list, 44px a
  row for a finger. The stack around it gives the width.
- **A posting's box** (`components/CardBox.tsx`), in the list, open and in the themes' samples, is a `Grid` on a `Surface`: the
  score's column, then the rest. How wide the column is, or that the score stands on top, is `--card-columns`, which a theme
  may set. The score is a `Meter`, the tags and the ways of working are `Chip`s, and the stars are a `ToggleGroup`. The press
  that opens the posting covers the whole card, under its other links and buttons.
- **Charts** are ViraUI's too (`@viraui/charts`, on visx, which is MIT), put together in `career/` in the theme's colours.
  Their figures are read above the plot, for the month pointed at or touched, and are all in the page's words as well.
- **Not ViraUI's**, only drawn like it, because the app's own does more: the sheet of the CV, with its colours; the desktop
  window's buttons, which copy the system's; the pages' bar on a phone.
- **Counts on an icon**, on the bell and in the phone's bar, are ViraUI's `Badge`. It grows leftwards from its corner:
  `badgeFrom` (`lib/badge.ts`) makes it start beside the icon instead, however many digits.

### Themes

Eight looks for the same page, chosen in Impostazioni → Aspetto (`components/ThemeField.tsx`) and kept on the device
(`lib/theme.ts`): Corallo, the first one, Cartelline, Stazione, Giornale, Radar, Tonale, Espressivo and Classico.

- **A sheet each**, `styles/themes/<id>.css`, all of them in the page's one stylesheet: `data-theme` on `<html>` says
  which applies. A sheet sets the tokens (colours, corners, letters), then the few rules that give the cards, the score
  and the header their shape. All of it is inside `@scope ([data-theme='<id>']) to (…)`: a theme stops at the samples of
  the others in «Aspetto», which the same rules draw, and at a CV (`.cv-page`), a sheet of paper that is the same in all.
- **Tokens on `:scope, .topbar`**, not on the page alone: a header can be dark on a light page (`color-scheme: dark`),
  and the build turns `light-dark()` into variables worked out where they are declared, so the header needs its own. The
  exception is its background, `--header-bg`: declared on the page, it stays the page's.
- **A primary colour too light for words**, like Corallo's on white, stays what fills ViraUI's buttons and switches, with
  `--on-primary` on it; the theme sets a darker `--accent` for words and thin lines.
- **Letters**: Fontsource's npm packages (OFL), served by the app like the rest: a browser takes a theme's font when
  something on the page is written in it, and the second file, with the letters of other languages (š, ł, ș), when one is.
- **A new one** is a sheet, its line in `index.css` and its name in `THEMES`. `test/theme.test.ts` checks that the three
  are there, and that words and edges have enough contrast, light and dark.
- A browser without `@scope` (before Chrome 118, Safari 17.4, Firefox 146) keeps ViraUI's black on white.

### `shared/`

| File | What |
|---|---|
| `types.ts` | Every type both apps use (no imports) |
| `api.ts` | `ApiRoutes` (every JSON call), `ServerEvents` (the live events), `onServerEvent` ([API](api.md)) |
| `rules.ts` | Thresholds, labels, list helpers, quick filters, sorts, `filterText` for the filters' reasons, the stars' and reasons' labels |
| `agencies.ts` | Generated by `npm run albo:update`: the Albo snapshot `isAuthorizedAgency` reads |
| `requirements.ts` | What a posting asks the person to have or be available for (licences, certificates, shifts, weekends), read with fixed rules, and whether the profile's «Cosa hai» has it; the hard ones cap the score (`missingBlocking`, judge.ts) (#265) |
| `pay.ts` | Pay as written, or estimated from the CCNL minimums; written pay below them (`belowMinimum`) or below the profile's «Netto minimo» (`underMinNet`, #266); what the contract must give, for the interview (`contractLines`, #268) |
| `cv.ts` | «Il tuo CV» (#264): the fields checked and trimmed (`cleanCv`), the headings in Italian and English, the colours, and «CV per questo annuncio» applied as an order only (`cvInOrder`) |
| `career.ts` | «La mia carriera» (#338): the dates of the CV read, the pay checked and trimmed (`cleanCareer`), every figure of the page and its words, a posting's pay beside today's (`payGap`), and each pay kept with its job when the CV is filled in again (`keepIds`) |
| `averages.ts` | Generated by `npm run averages:update`: the prices month by month and the average pay by kind of work and age |
| `interview.ts` | «Preparati al colloquio» (#268): what to bring, from the papers everyone needs and what the posting asks. The next interview (#377): its words, its place, Google Calendar's link and the `.ics` file |
| `sources.ts` | Sources as people see them: names, the attribution their terms ask for |
| `cloudAi.ts` | The models on the internet a profile can choose, their prices, the cost of tokens and the month's estimate; the monthly limit's bounds and DeepSeek's low credit |
| `activity.ts` | The status icon's line, its panel's and Stato's lines |
| `contacts.ts` | Emails and Italian phone numbers in a posting |
| `suggestions.ts` | Curated suggestions for the profile forms |

Keep server and web in sync through these files: don't duplicate thresholds or labels.

### Elsewhere

- `deploy/`: `llm-router.sh` and `llm-presets.ini` (settings for single models) for the AI container; the systemd user
  units and `install.sh` are no longer maintained.
- `scripts/`: `start.sh`, `update.sh`, `smoke.sh` (CI's Docker check), `try-windows.ts` (CI's check of the Windows installer), `screenshots.sh`, `check-safety.mjs`
  (pre-commit and CI), `docs.ts` (`npm run docs`), `bundle-server.ts` (`npm run bundle:server`: the server and its
  packages in one file, `dist/server/job-radar.mjs`, with its readers beside it (`pdf-worker.mjs`, `page-reader.mjs`)
  and the web page in `dist/server/web`, for the installer of #113; `test/bundle.test.ts` starts it in an empty folder),
  `build-desktop.ts` (`npm run build:desktop`: the desktop app with that server, a copy of Node and llama.cpp) and
  `release-version.ts` (the release both write into what they build).
- `apps/desktop/`: the desktop app (#113), not an npm workspace. `src-tauri/src/main.rs` is a Tauri shell whose
  only page of its own is `splash/index.html`, the small «Si sta avviando…» window (`show_starting`): it starts the one-file server with `JOB_RADAR_PACKAGE=desktop` and the app-data folder as
  `JOB_RADAR_HOME`, waits for the port, shows the page in its window, restarts a server that stops after a while,
  and keeps the tray menu. The server stops when the app closes its input (`index.ts`). «Aggiorna ora» (in the header, or in Stato):
  the server asks the shell with a line on its output (`@job-radar-shell update`, which the shell keeps out of the
  log) and the shell tells how it goes with lines on the server's input (`updates.ts`, the `update` event); with
  tauri-plugin-updater it reads the release's `latest.json`, downloads the package for this system, checks it
  against the project's public key (`tauri.conf.json`), stops the server, installs it and starts again. Impostazioni →
  «App sul computer» works the same way (`desktop.ts`): `@job-radar-shell autostart on|off`, `@job-radar-shell
  quit` and `@job-radar-shell open data|backups` from the server (`ask_of` in `main.rs` reads them), and `autostart
  on|off` from the shell at each start and after each change, from the page or the tray. A start that fails (#163):
  before stopping, the server says why with `@job-radar-shell failed damaged [<copy> <when>]`, `failed migration
  [<version>]` or `failed disk` (`failureLine` in `db/connection.ts`), and the shell shows an Italian message with
  what can be done (`failure_message`); a copy the person chose is put back at the next start (`JOB_RADAR_RESTORE`,
  `restoreCopy`). The shell writes a commented
  `.env` (`ENV_TEMPLATE`) the first time; Impostazioni → «Dal telefono» changes its `HOST` and `UI_PASSWORD`,
  «Più persone in casa» its `AUTH_MODE` (`envFile.ts`, which keeps the comments), and each asks `@job-radar-shell restart`: the shell stops the server and starts
  it again at once (`restart_server`), which reads the `.env` afresh. CI builds
  it on three systems (`.github/workflows/desktop.yml`), for pull requests and for each release, whose page gets the
  installers and, signed with the project's key, `latest.json`; [Install](install.md#the-desktop-app) says how to
  install and build it.
  Its AI is llama.cpp's own build for the system, pinned by version and sha256 in `build-desktop.ts`, which keeps only
  what `llama-server` needs, in `server/ai`, and starts it once to see that nothing is missing.
  The Node it runs is `job-radar-node` (`externalBin` in `tauri.conf.json`, which `build-desktop.ts` reads;
  `NODE_BINARY` in `main.rs`, whose test checks the two agree): the `.deb` puts it in `/usr/bin`, where `node` would
  clash with the system's Node. The Windows installer closes the app and its AI, then deletes the page's files of the version before
  and the `node.exe` of 0.53.0, which an update would leave behind (`src-tauri/windows/hooks.nsh`); CI installs it
  over the current release on a Windows machine and opens it (`scripts/try-windows.ts`). The installer's pictures
  are `windows/sidebar.bmp` and `header.bmp`, drawn from `icons/icon.png` at the sizes Tauri asks for. Every icon comes from `apps/web/public/icon.svg`, in Corallo's coral and black. On a Mac the app is signed ad hoc without the hardened runtime
  (`hardenedRuntime: false`): Tauri signs that Node again, which drops Node's own entitlements, and under the hardened
  runtime V8 can't reserve its memory. A Developer ID with notarization would need the hardened runtime back, with an
  entitlements file allowing JIT (`com.apple.security.cs.allow-jit`, `allow-unsigned-executable-memory`).
  The window (`build_window`) loads the server's own address and keeps to it: `on_navigation` gives other sites to
  the browser (and refuses `file:`, `javascript:`, `data:`), `on_new_window` gives every new window to the browser
  (the `target="_blank"` links), `on_download` lets the webview save to the Downloads folder and says where. The
  opener plugin's link script is off: it would catch those links and ask the shell over IPC, which the page can't.
  The window has no title bar of the system's: the page's header is it (`decorations: false` on Windows and Linux,
  where Tauri still resizes it from its edges; on a Mac `titleBarStyle: Overlay`, the three buttons over the
  header). `initialization_script` marks the page `<html data-desktop="mac|windows|linux">` before its scripts run,
  and only then does the page show the room for the Mac's buttons, or its own buttons (`lib/desktopWindow.ts`,
  `WindowControls`), and make the header a drag region. In the window only the box under the header scrolls
  (`.scroller`, shell.css), so the header and its buttons reach the window's edge and the scroll bar starts under them;
  `scrollByKeys` (`lib/desktopWindow.ts`) gives that box the keys of a page pressed on nothing or on the header. The one capability, added at run time for the server's
  exact address and the app's window (`window_capability`), allows only the window commands the header uses
  (`WINDOW_PERMISSIONS`: dragging, minimising, maximising or restoring, closing, zooming), printing and showing the computer's
  notifications (#262: the notification plugin's script makes the page's `Notification` the system's, used by «Notifiche
  sul computer» in the bell), so the page can call nothing else of the shell. Closing the window hides it (on a Mac the Dock
  icon goes too); the first close says so first, in a message over the window (`close_window`, once: a
  `close-explained` mark in the config folder); before «Aggiorna ora» installs, a `reopen-window` mark in the config folder opens it again in the
  new version, `--autostart` or not. Windows gets WebView2 when missing (`webviewInstallMode`:
  `downloadBootstrapper`, which adds nothing to the installer; WebView2 is part of Windows 11 and of an up-to-date
  Windows 10, so it is rarely downloaded); `src-tauri/Info.plist` lets the Mac's webview load `http://127.0.0.1`.
- `docker-compose.yml`, `docker-compose.image.yml`, `Dockerfile`: [Install](install.md).
