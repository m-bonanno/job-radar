# Data model

Where Job Radar keeps what it knows, and what each table and column means. The lists of migrations, tables,
columns and indexes below are **generated** from the code by `npm run docs` (`scripts/docs.ts`); the paragraph
under each table and the «Meaning» column are written by hand, and the script keeps them when it runs again.
`npm test` fails when this page no longer matches the schema, or when a column has no meaning yet.

## Where data lives

| What | Where | Notes |
|---|---|---|
| Profiles | The `profiles` table of the database | One row per person looking for work, under a random id: name, area, the jobs to look for, filters, Telegram choices, the home's coordinates. Shape: `Profile` in [`shared/types.ts`](../shared/types.ts). Older releases kept one file each in `private/profiles/`: they are imported at the first start (`profileImport.ts`) |
| CVs | `private/` (paths listed in the profile's `cvFiles`; uploaded ones in `private/cv/<profile id>/`) | PDFs, read only by the profile's AI; their text is kept in `cv_files`, the CV made in Job Radar in `cv_docs` (its PDF is made by the browser and saved where the person chooses) |
| Deleted profiles | `private/.deleted/` | A deleted profile's JSON and CVs, for 30 days ([Privacy](privacy.md#retention-and-deletion)) |
| Imported profile files | `private/.imported/` | The files of `private/profiles/` after the import, for 30 days |
| Database | `data/job-radar.db` | SQLite (`node:sqlite`, WAL mode): postings, matches, lookups, settings. The tables below |
| The desktop app's AI | `data/ai-engine.json` | The process, port and key of the one running, so that the next start stops one left behind (`engine.ts`) |
| Database copies | `data/backups/` | One a day (the last 7) and one before each new version or schema change (the last 3): [Install → Backups](install.md#backups-and-moving) |
| A damaged database | `data/job-radar-damaged-<when>.db` | The file a copy replaced when the desktop app put one back after a failed start (#163), with its `-wal`; kept, never removed by the app |
| CV copies | `data/backups/profiles-YYYY-MM-DD/` | The profiles' CVs, once a day, the last 7 (the profiles are in the database copies) |
| Timetables | `data/transit/` | The imported bus network (`timetable.json`, `stops.json`), the GTFS feeds chosen in Impostazioni (`feeds/`) or the PDFs it came from, `stop-overrides.json`: [Transit](transit.md) |
| AI models | `models/` (Docker: `LLM_MODELS_DIR`; without Docker: `MODELS_DIR`) | GGUF files downloaded from the app |
| Keys and secrets | `.env`, and the `settings` table for keys set in the app | Never sent back to the browser |

`private/`, `data/`, `models/` and `.env` are git-ignored and are never copied into the Docker image (they are
mounted). They are in the project folder, or all in `JOB_RADAR_HOME` when it is set (an installed app's own folder;
`DATA_DIR`, `PRIVATE_DIR` and `MODELS_DIR` move one each): [Install → The `.env` file](install.md#the-env-file).

## The entities

- **Job** (`jobs`): one posting as a source gave it, shared by every profile. Its id is `<source>:<sourceId>`
  (`manual:…` for postings added by hand). A copy of a posting already stored (the same title, company and town
  however the site writes them, for a staffing agency the same text too, or the same opening text under another name)
  is stored too but points to the first one through `duplicate_of`, and gets no match of its own. A posting added by
  hand can be a private message: next to it, the other profiles get the first copy a source gave, and with several
  people at home (sign-in) it never joins one already found.
- **Match** (`matches`): a job for one profile, keyed by both ids. It carries everything that depends on the
  person: the rule filters' verdict, the AI's score, trust and reasons, the user's state (`new`, `saved`,
  `applied`, `hidden`, `expired`), the application and its follow-up, the cover letter, the distance and bus time from home,
  and the Telegram alert. The UI's `Match` type is a match joined with its job and employer
  (`db/matchView.ts`).
- **Company** (`companies`, `company_info`): what OpenStreetMap says about an employer in a town (or about its shop
  near a place a posting names), and what its website, Wikipedia and a web search say about it. Shared by the jobs
  that name it (`jobs.company_key`, `jobs.branch_key`).
- **Places** (`geo_places`, `area_places`): positions of job locations, and the districts and nearby towns of a
  profile's town (and of a job's town). Lookups cached so that OpenStreetMap is asked as little as possible.
- **Source runs** (`source_status`): how each source's last search went, for «Stato» and the health checks.
- **Settings** (`settings`): a key-value table for everything else that must survive a restart (see below).
- **Application**: not a table of its own: the `applied_at`, `app_*` columns of a match.
- **Profile** (`profiles`, `cv_files`, `cv_docs`, `career`, `profile_photos`): a person looking for work, as JSON under a random id,
  the text read from their CVs, the CV made in Job Radar, the pay of their jobs and their photo. Matches, ratings, place reports and marks in `settings` carry its id; deleting a profile deletes them all.
- **Place report** (`place_reports`): «Posizione sbagliata?» on a job, with copies of the posting and of what the app
  used, for Stato.

```
jobs 1 ──< matches >── profiles 1 ──< cv_files
                                 profiles 1 ── 1 cv_docs
                                 profiles 1 ── 1 career
                                 profiles 1 ── 1 profile_photos
jobs >── companies  (company_key: the employer in the town; branch_key: its shop near the named place)
jobs >── company_info (company_key: who the employer is)
jobs ──> jobs (duplicate_of: the first copy of the same posting)
```

### The `settings` table

One row per key, value as text. The keys fall into a few families:

| Keys | What |
|---|---|
| `secret:jooble.apiKey`, `secret:brave.apiKey`, `secret:adzuna.appId`, `secret:adzuna.appKey`, `secret:telegram.token`, `secret:telegram.chatId`, `secret:telegram.warnChatId` | Keys set in Impostazioni: they win over `.env`; cleared in the app, `.env` counts again (`settings.ts`) |
| `option:linkedin.enabled`, `option:freehire.enabled`, `option:freehire.companyPagesOnly`, `option:cliclavoro.enabled`, `option:jooble.enabled`, `option:adzuna.enabled`, `option:adzuna.everyHours`, `option:brave.refreshMonths` | Switches set in Impostazioni (Jooble and Adzuna are on unless switched off: off keeps their keys) |
| `option:jooble.keyAt`, `option:adzuna.keyAt` | When the key was last changed in Impostazioni: its line there tells only the searches made after it |
| `<mark>:<profile id>` with `notifyEnabledAt`, `digestSentOn`, `weekly`, `quietDay`, `stoppedTold`, `telegramLink` | Marks kept per profile (since when alerts are on, the last daily summary, weekly summary, quiet-day line, the «radar fermo» message, and the pending link to a private chat: the hash of its code and when it expires): removed with the profile (`db/settings.ts`) |
| `braveSearches:<month>`, `braveSearchesWeek:<day>`, `adzuna:calls:<day>`, `adzuna:checks:<day>` | Counters per period, for the free limits; past periods are removed by the daily clean-up |
| `jooble:cooldown`, `linkedin:cooldown`, `cliclavoro:cooldown` | A source's pause after it asked to slow down: survives restarts |
| `health:<problem>`, `aliveAt`, `offPeriod`, `backup:lastError` | The health checks' memory: when each problem was last told, the last sign of life, the last time the computer was off, the last failed backup |
| `ai-spend:<profile id>`, `ai-balance:<key's last characters>`, `bell:update` | What was last told, so it is told once: how far into its limit a profile's month is (80 or 100%), a DeepSeek key with little credit (`aiSpend.ts`), a new version in the bell (`notifications.ts`) |
| `scorer:samples`, `scorer:retriedOn` | How long the last scorings took, for the progress bar's estimate; the day failed scores were last tried again (`pipeline.ts`) |
| `poll:sent:<source>` | The searches sent by the last runs, until one ends without being stopped by a limit, a JSON list: the next run sends the others (`pipeline.ts`) |
| `llm:model`, `llm:model:ollama`, `llm:server` | The AI model chosen in Modello AI, one for llama-server and one for Ollama; the AI server last seen at `LLM_BASE_URL`, so Ollama still off after a restart is still Ollama, and the desktop app keeps it instead of its own AI (`models.ts`, `llmServer.ts`) |
| `llm:speed`, `llm:off` | How long the last postings took with the model in use, and whether it goes on the processor alone (`speed.ts`); the AI turned off with «Vai avanti senza punteggi» (`models.ts`) |
| `telegram:seenChats`, `roomAt` | The channels and groups the bot was added to, to pick one in Impostazioni; the last time a message, a question to an AI on the internet or the AI's queue was about to start (on a full disk this write fails, and none does) |
| `appVersion` | The version that last opened the database (a new one makes a copy first) |
| `transit:feeds`, `transit:feeds:checkedAt` | Impostazioni → «Autobus» (`transit/feedImport.ts`): the chosen feeds (company, area, licence, the Mobility Database's address, and the ETag and date of the copy kept in `data/transit/feeds/`), and when they were last asked for |
| `update:latest`, `update:checkedAt`, `update:next`, `update:error`, `update:since`, `update:told` | The update check (`updates.ts`): the newest release's number and date, the last check, the next one and why the last failed, since when this version has been behind, the Monday of the last week a new version was told |

## Retention

The daily maintenance (`db/prune.ts`, from `startPruning` in `pipeline.ts`) deletes:

- jobs first seen more than 90 days ago, with their matches, **except** the ones saved or applied to;
- company, place and area lookups checked more than 90 days ago; what is said about an employer
  (`company_info`) only once no remaining job names it;
- the counters of periods that are over;
- the sign-in sessions that expired (`AUTH_MODE=household`);
- the «Posizione sbagliata?» reports looked at in Stato more than 90 days ago (open ones stay);
- the ratings of postings already gone that learning no longer uses: given before the profile's last reset, or past
  its newest 400 (`pruneRatings` in `db/ratings.ts`);
- the folders of `private/.deleted/` (deleted profiles) and `private/.imported/` (profile files moved into the
  database) older than 30 days (`purgeDeletedProfiles` in `profiles.ts`).

Lookups are also refreshed before that: companies after 30 days, job places and areas after 90.

## Migrations

The schema is a list of numbered steps, `MIGRATIONS` in
[`apps/server/src/db/migrations.ts`](../apps/server/src/db/migrations.ts). A database stores the step it is at in
`PRAGMA user_version`; at each start (`db/connection.ts`) the steps after it run once, in order, each in a
transaction. Before the first step runs on an existing database, it is copied to `data/backups/`
(`job-radar-v<old>-before-v<new>.db`, or `job-radar-before-schema-<n>.db` for a development build).

To change the schema, or to update stored rows once:

1. Add a new step at the **end** of `MIGRATIONS`, with the next number and a short name. Never edit a released
   step: databases out there have already run it.
2. Use `addColumn()` for new columns (it skips a column that is already there); a one-time update is plain SQL or
   a loop over the rows inside the step.
3. Run `npm run docs`: it adds the step and the new columns below with `TODO` as their meaning. Write the meaning.
4. `npm test`: `apps/server/test/upgrade.test.ts` upgrades a database of an old release (`test/fixtures/db-v1.sql`)
   and checks it ends with the same schema as a new one; add rows to it when the step updates stored data.

<!-- generated:migrations (npm run docs: edit MIGRATIONS in apps/server/src/db/migrations.ts, not this list) -->

| Step | What it does |
|---|---|
| 1 | schema before numbered migrations |
| 2 | health, prompt version, reminder snooze |
| 3 | full text of postings read from their page |
| 4 | freehire links say they come from the app |
| 5 | alerts over the hourly cap kept until summarized |
| 6 | one-time updates that used to run at every start |
| 7 | the filters' verdict as a rule and a value |
| 8 | postings that leave the employer unnamed |
| 9 | the same posting under another name |
| 10 | walking can beat the bus |
| 11 | the same posting with its title or company written another way |
| 12 | the branch near the place a posting names |
| 13 | ratings and what the AI learns from them |
| 14 | profiles and the text of their cvs in the database |
| 15 | the people of the household, their sessions and whose each profile is |
| 16 | reports of a wrong workplace, distance or bus time, with what the app used |
| 17 | the AI on the internet a profile can choose, its calls, and the model behind each score |
| 18 | a household key for the AI on the internet, and the profiles an admin lets use it |
| 19 | whether a posting is still open: its last day to apply, when its source closed it, and postings put back |
| 20 | what each rated posting says, as numbers, to find the rated postings most like a new one |
| 21 | part-time read again: in a description only a week of hours counts, not a shift or a course |
| 22 | whether a source still lists a posting: when it last did, and since when it no longer does |
| 23 | a staffing agency read as the employer is the publisher: the lookups made for it leave the posting |
| 24 | the questions for the interview the profile's AI wrote for a job |
| 25 | the CV as fields, one per profile |
| 26 | the address on the employer's own website, placed on the map |
| 27 | where the source took a posting from |
| 28 | a monthly spending limit for the AI on the internet |
| 29 | the notifications of the bell in the header |
| 30 | a photo for a profile |
| 31 | the pay of a career |
| 32 | the next interview |
| 33 | chief towns moved from the middle of their province to the town |

<!-- end generated:migrations -->

## Tables

Times are ISO strings in UTC (`db/clock.ts`); booleans are `INTEGER` 0/1; JSON columns hold the types named in
[`shared/types.ts`](../shared/types.ts).

<!-- generated:schema (npm run docs: tables and columns come from the migrations; edit only the paragraphs and the «Meaning» cells) -->

### `jobs`

One row per posting found by a source or added by hand, shared by every profile (`db/jobs.ts`).

| Column | Type | Meaning |
|---|---|---|
| `id` | TEXT, primary key | `<source>:<source_id>` |
| `source` | TEXT, not null | Where it came from: `jooble`, `freehire`, `adzuna`, `cliclavoro`, `linkedin`, `manual` (`SourceId`) |
| `source_id` | TEXT, not null | The posting's id at its source (for `manual`, made from its link or text, and with sign-in at home from who added it) |
| `title` | TEXT, not null | The posting's title |
| `company` | TEXT | The company as the source names it (may be a recruiter or job site) |
| `location` | TEXT | The place as the source writes it ("Rho (MI)", "Da remoto"), without stray separators: a lone comma is no place (#238) |
| `description` | TEXT | The posting's text, its first 20,000 characters, then «…» (one stored by an older release can be longer): the source's excerpt, or the whole text when the source or the posting's own page gave it |
| `url` | TEXT, not null | Link to the posting (freehire's and Adzuna's are click-counting redirects, never opened by the app) |
| `posted_at` | TEXT | When the source says it was published, if it says |
| `salary` | TEXT | Pay as the source gives it, if any |
| `contract` | TEXT | Contract as the source gives it, if any |
| `dedup_key` | TEXT, not null | Title, company and town normalized (`dedupKey` in `text.ts`): a new posting with the same key within 30 days is a copy |
| `duplicate_of` | TEXT | The id of the first copy of the same posting, for a copy; null for the first one |
| `first_seen_at` | TEXT, not null | When Job Radar first stored it: the lists' "new" and the 90-day retention count from here |
| `company_key` | TEXT | The employer's key in `companies` and `company_info` ("name\|town"), set by the company check; null without a named employer |
| `details_tried_at` | TEXT | When the full description was last asked from the source (LinkedIn) |
| `details_failures` | INTEGER, not null, default 0 | Failed full-description fetches in a row |
| `company_norm` | TEXT | `normalize(company)`: counts a company's postings through an index |
| `facts` | TEXT | Details the AI read off the posting (JSON `JobFacts`: pay, CCNL, contract, hours, experience, perks, employer) |
| `facts_at` | TEXT | When the facts were last read (set on failure too) |
| `facts_v` | INTEGER, not null, default 1 | Version of the facts prompt (`FACTS_VERSION`): older ones are read again while the AI is idle |
| `posting_address` | TEXT | Workplace address written in the posting (picked by the AI, kept only when found word for word); with no position until the map has answered |
| `posting_lat` | REAL | Its position |
| `posting_lon` | REAL | Its position |
| `posting_checked_at` | TEXT | When the posting (and its page) was searched for an address |
| `part_time` | INTEGER | 1 when the contract or title say part-time, or the text a part-time week («20 ore settimanali»), 0 when not, null when not computed yet |
| `full_text` | INTEGER, not null, default 0 | 1 when `description` is the whole posting read from its own page, not the source's excerpt |
| `text_key` | TEXT | Title, town and opening words of the text (`textKey`): the same posting under another company name is a copy |
| `place_name` | TEXT | The district or village of the profile's area that the posting names, if any (`workplace.ts`) |
| `place_lat` | REAL | Its centre |
| `place_lon` | REAL | Its centre |
| `branch_key` | TEXT | Key in `companies` of the employer's shop nearest that place (`findBranch` in `company.ts`), if one was looked for |
| `apply_by` | TEXT | The last day to apply, inclusive (YYYY-MM-DD), when this copy's source states one (freehire, in its search or when asked). The posting listed shows the latest of its copies' days; the day after, it goes to «Scaduti» by itself (`expiry.ts`) |
| `closed_at` | TEXT | When freehire says this copy closed, once asked about it (ClicLavoro Veneto: when its page was first seen saying «Richiesta chiusa o scaduta»). The posting listed counts as closed when a copy is and no freehire or ClicLavoro Veneto copy is still open; then it goes to «Scaduti» by itself |
| `open_checked_at` | TEXT | When freehire was last asked (or ClicLavoro Veneto's page last read) whether the posting is still open (at most once a day, only while it is in «Da vedere» or «Salvati»); null when never |
| `open_listed_at` | TEXT | When this copy's source last said it still lists the posting (freehire shows it, ClicLavoro Veneto's page is still open, Adzuna's search by the exact title finds it, #240): «freehire lo mostrava ancora 2 h fa» in the posting's «Tutti i dati». Kept when an answer concludes nothing; null when never |
| `open_missing_at` | TEXT | Since when this copy's source no longer finds the posting (freehire's 404, Adzuna's search by the exact title with every result in hand): «Forse scaduto» on the card, unless another copy is still listed; never moves it to «Scaduti» by itself. Cleared when found again; null when never missing |
| `via` | TEXT | Where the source took the posting from, as it names it (freehire's `source`: `teamtailor`, `whatjobs-it`); a site that only gathers others' postings gets a note on the card. Filled in by the daily check for postings found before it was kept |

Indexes: `jobs_company` (company_norm, first_seen_at); `jobs_dedup` (dedup_key); `jobs_duplicate_of` (duplicate_of); `jobs_first_seen` (first_seen_at); `jobs_text_key` (text_key).

### `matches`

A job for one profile: its turn in the AI's queue, the verdict, what the user did with it, the alert
(`db/matches.ts`; as the UI shows it: `db/matchView.ts`).

| Column | Type | Meaning |
|---|---|---|
| `job_id` | TEXT, part of the primary key, → jobs.id (on delete cascade) | The job |
| `profile_id` | TEXT, part of the primary key | The profile's id (`profiles.id`) |
| `query` | TEXT | The search word that found it; `aggiunto a mano` for a posting added by hand |
| `status` | TEXT, not null | `pending` (waiting for the AI), `filtered` (discarded by the rules), `scored`, `error` (the AI gave up) |
| `filter_reason` | TEXT | Why the rules discarded it, as text (kept for older versions after a rollback) |
| `score` | INTEGER | Fit 0-100 (labels and thresholds in `shared/rules.ts`) |
| `track` | TEXT | Which of the profile's tracks it fits (`other` for none) |
| `reasons` | TEXT | JSON array: why it fits, in Italian |
| `red_flags` | TEXT | JSON array: what to watch out for |
| `error` | TEXT | Why scoring failed, for `error` |
| `scored_at` | TEXT | When it was scored |
| `user_state` | TEXT, not null, default 'new' | `new`, `saved`, `applied`, `hidden` («Non mi interessa», a weak low rating), `expired` («Segna come scaduto»: no longer open, not a rating) |
| `notified_at` | TEXT | When it was sent on Telegram (alone or in a summary) |
| `created_at` | TEXT, not null | When the match was made |
| `trust` | INTEGER | How genuine the posting looks, 0-100 |
| `trust_notes` | TEXT | JSON array: the evidence behind `trust` |
| `retry_after` | TEXT | Not before this time: a match put aside (its source paused, the AI restarting) |
| `telegram_message_id` | INTEGER | The Telegram message it was sent in (buttons and resending) |
| `generation` | INTEGER, not null, default 0 | Bumped whenever the match is queued again: a score computed for an older generation is dropped |
| `notify_error` | TEXT | Why the posting's Telegram alert hasn't left yet: its last failure, or «in partenza» from the score until it is sent or found not wanted. Tried again every 5 minutes instead of being lost |
| `attempts` | INTEGER, not null, default 0 | Failed scoring attempts in a row (AI down, timeouts): `error` after a few |
| `roles` | TEXT | JSON array: the 1-3 roles the posting hires for (`JOB_ROLES`) |
| `distance_km` | REAL | Straight-line distance from the profile's home |
| `distance_precise` | INTEGER, not null, default 0 | 1 when measured to the workplace's address, 0 to the town's centre |
| `work_address` | TEXT | Workplace address typed by the user for this job |
| `work_lat` | REAL | Its position |
| `work_lon` | REAL | Its position |
| `bus_minutes` | INTEGER | Door-to-door minutes with the profile's usual hours (by bus, or on foot when `bus_walk`) |
| `bus_key` | TEXT | What `bus_minutes` was computed for (timetable, day and hours, home, workplace, how many lines had run out that day): any change computes it again |
| `letter` | TEXT | The cover letter written for this job (JSON `CoverLetter`) |
| `telegram_buttons` | INTEGER, not null, default 0 | 1 when its Telegram message has its own buttons (not a daily summary or an old message) |
| `applied_at` | TEXT | The day the application was sent |
| `app_stage` | TEXT | Where the application stands: `sent`, `reply`, `interview`, `offer`, `no` |
| `app_notes` | TEXT | The user's notes on the application |
| `app_reminded_at` | TEXT | When the follow-up reminder was sent |
| `prompt_v` | INTEGER | Version of the scoring prompt (`PROMPT_VERSION`) the score came from |
| `app_remind_after` | TEXT | «Ho sollecitato», «Ricordamelo tra 4 giorni» or «Aspetto risposta»: the next reminder goes out after this |
| `notify_deferred` | INTEGER, not null, default 0 | 1: good enough for an alert but over the hourly cap, counted in the next «Altri N annunci» message |
| `filter_kind` | TEXT | The rule that discarded it (`FilterKind`: `keyword`, `blocked-place`, `out-of-area`, `language`…) |
| `filter_value` | TEXT | The word or place that decided it |
| `anonymous` | INTEGER, not null, default 0 | 1: the employer is left unnamed by a publisher that may not do so («Azienda non indicata», `judge.ts`) |
| `bus_walk` | INTEGER, not null, default 0 | 1 when the minutes are on foot: walking all the way beats the buses |
| `fit_score` | INTEGER | The fit: the AI's score after the fixed rules, before the profile's ratings moved it (`score` = `fit_score` + `taste_shift`); the inbox's scores follow a new summary from it (`taste.ts` retaste) |
| `taste_shift` | INTEGER | Points the profile's ratings added or took (`judge.ts` tasteMove: at most 15, up less near the top, never up for a suspicious posting); NULL: none |
| `taste_note` | TEXT | Why, in a short Italian sentence: shown on the card only, never in the reasons Telegram sends; NULL without a shift |
| `model` | TEXT | The model that gave the score: the local model's file or a model on the internet (`claude-haiku-5-5`, …), so scores from different models can be told apart; NULL: scored before the column existed, always by the local model |
| `reopened_at` | TEXT | When the user took the match out of «Scaduti» (put back, saved, added again by hand): from then on Job Radar no longer moves it there by itself (`expiry.ts`) |
| `interview` | TEXT | «Preparati al colloquio» (#268): the likely questions and what to ask, written by the profile's AI for this job (JSON `InterviewPrep`); null until asked for |
| `bell_at` | TEXT | When the posting was counted in the bell's «annunci nuovi» row (#262), so a new score of it (a rescore) doesn't count it again; NULL: not counted |
| `app_interview` | TEXT | The next interview (#377), JSON `StoredInterview`: `at`, `mode`, `where`, and `waiting` once answered «Aspetto risposta»; kept from the page, `setAt` (when it was written: a reminder due before then is not given), `told` (the last reminder given) and `point` (its address on the map). NULL: no day |

Indexes: `matches_profile` (profile_id); `matches_status` (status).

### `source_status`

How each source's last search went (`db/sources.ts`), for «Stato» and the health checks.

| Column | Type | Meaning |
|---|---|---|
| `source` | TEXT, primary key | The source id |
| `last_run_at` | TEXT | When it last searched |
| `last_ok_at` | TEXT | When a search last answered (equal to `last_run_at` with `last_error` set: a partial run) |
| `last_error` | TEXT | What failed in the last run, if anything |
| `last_found` | INTEGER | Postings found in the last run |
| `last_new` | INTEGER | Of which new |
| `zero_runs` | INTEGER, not null, default 0 | Runs in a row that found nothing (a source that changed its format fails silently) |

### `settings`

Keys and values that survive a restart: see [The `settings` table](#the-settings-table) above (`db/settings.ts`).

| Column | Type | Meaning |
|---|---|---|
| `key` | TEXT, primary key | The key |
| `value` | TEXT, not null | Its value, as text (JSON for structured ones) |

### `companies`

Employers on OpenStreetMap, cached (`company.ts`, `db/companies.ts`): one row per employer and town, and one per
employer's shop near a place a posting names.

| Column | Type | Meaning |
|---|---|---|
| `key` | TEXT, primary key | Normalized `<company>\|<town>`; `branch\|<company>\|<place>\|<town>` for a shop near a place |
| `found` | INTEGER, not null | 1 when the map has it |
| `osm_name` | TEXT | Its name on the map |
| `osm_type` | TEXT | Its kind on the map (Nominatim's type: `supermarket`, `company`…) |
| `address` | TEXT | Its address, from the map's description |
| `checked_at` | TEXT, not null | When it was looked up (again after 30 days) |
| `lat` | REAL | Its position |
| `lon` | REAL | Its position |
| `lookup_v` | INTEGER, not null, default 1 | How it was looked up: older misses are tried again when the lookup improves |
| `site_address` | TEXT | The address on the employer's own website (its home page, with postcode and town, as written) that the map placed near the job, for an employer OpenStreetMap doesn't know (#110); null: none, or none found on the map |
| `site_lat` | REAL | Latitude of `site_address` |
| `site_lon` | REAL | Longitude of `site_address` |
| `site_checked` | TEXT | The website's addresses (JSON, as `company_info` holds them) when they were last looked up on the map; null: never. Looked up again only when the website says otherwise |

### `area_places`

A town's districts and nearby towns from OpenStreetMap (Overpass), offered as zones in the profile (`areas.ts`), and
the districts and villages around the centre of a job's town that isn't the profile's, for the place a posting names.

| Column | Type | Meaning |
|---|---|---|
| `key` | TEXT, primary key | Normalized town and radius in km; `near\|v1\|lat,lon` for the places around a job town's centre (rounded to 3 decimals) |
| `data` | TEXT, not null | JSON `AreaPlaces`; for a job town, a JSON list of places (name, lat, lon) |
| `checked_at` | TEXT, not null | When it was looked up (again after 90 days) |

### `geo_places`

Job locations ("Rho (MI)") placed on the map by Nominatim, cached (`geo.ts`).

| Column | Type | Meaning |
|---|---|---|
| `key` | TEXT, primary key | Normalized location |
| `found` | INTEGER, not null | 1 when found |
| `lat` | REAL | Its position |
| `lon` | REAL | Its position |
| `checked_at` | TEXT, not null | When it was looked up (again after 90 days) |

### `company_info`

What public pages say about an employer (`about.ts`), by the same key as `companies`.

| Column | Type | Meaning |
|---|---|---|
| `key` | TEXT, primary key | Normalized `<company>\|<town>`, as `jobs.company_key` |
| `info` | TEXT, not null | JSON `CompanyInfo`: its website, Wikipedia page, when Brave was asked, the AI's summary (never Brave's results) |
| `checked_at` | TEXT, not null | When it was gathered (website and Wikipedia again after 30 days) |

### `ratings`

The stars a profile gave a posting («Ti piace?») and why, and the postings it hid («Non mi interessa», a weak low rating) (`db/ratings.ts`). A copy of what the card showed is kept, so a rating outlives its posting (`prune.ts`): once the posting is gone it stays only among the profile's newest 400 and if given after the last reset (`pruneRatings`). Only the profile's AI and the comparing model (`vector`) read them.

| Column | Type | Meaning |
|---|---|---|
| `profile_id` | TEXT, part of the primary key | Profile |
| `job_id` | TEXT, part of the primary key | The posting rated (may be pruned since) |
| `stars` | INTEGER | 1 to 5; NULL: hidden without stars |
| `hidden` | INTEGER, not null, default 0 | 1 while the posting is hidden («Non mi interessa») |
| `reasons` | TEXT, not null, default '[]' | JSON list of the chips of «Perché?» (`RatingReason` ids, `shared/rules.ts`) |
| `note` | TEXT | The short note of «Perché?», if any |
| `rated_at` | TEXT, not null | When it was last rated or hidden: the newest teach the AI first |
| `title` | TEXT, not null | Copy of the posting's title |
| `employer` | TEXT | Copy: who hires (or who published) |
| `town` | TEXT | Copy: the town |
| `roles` | TEXT, not null, default '[]' | Copy: JSON list of its roles |
| `pay` | TEXT | Copy: the pay as the card showed it |
| `distance_km` | REAL | Copy: the distance from home |
| `score` | INTEGER | Copy: the AI's score when it was rated («Quanto l'AI ti capisce» compares it with the stars) |
| `vector` | BLOB | What the rated posting says, as numbers: 1024 float32 made by the comparing model from its title, employer, town and the start of its description (`embeddings.ts`); null until made |
| `vector_model` | TEXT | The comparing model that made `vector`; another model's numbers are made again |

Indexes: `ratings_rated_at` (profile_id, rated_at).

### `taste`

What a profile's AI learned from its ratings: the summary the taste question reads (Profilo, «Cosa l'AI ha imparato dai tuoi voti», `taste.ts`).

| Column | Type | Meaning |
|---|---|---|
| `profile_id` | TEXT, primary key | Profile |
| `summary` | TEXT | JSON `TasteSummary` (likes, dislikes, deal-breakers); NULL: nothing learned |
| `own` | TEXT | JSON `TasteSummary` of the items the user wrote (or reworded) in the summary: the AI keeps them, first, when it writes it again; NULL: none |
| `built_from` | INTEGER, not null, default 0 | How many ratings the AI wrote it from (0: written by the user) |
| `updated_at` | TEXT | When the summary last changed (by the AI or the user) |
| `learned_at` | TEXT | The newest rating the summary has read: newer ones count towards «ogni N voti» |
| `reset_at` | TEXT | «Ricomincia da zero»: ratings before this stop counting |
| `rescored_at` | TEXT | When the inbox last followed it (the taste question asked again; after the AI's summary at most once a day) |
| `rescore_due` | INTEGER, not null, default 0 | 1: the summary changed since, the inbox is to follow it |

### `profiles`

The people looking for work (`db/profiles.ts`, validated by `profiles.ts`). A deleted profile's row goes at once (its
JSON waits 30 days in `private/.deleted/`).

| Column | Type | Meaning |
|---|---|---|
| `id` | TEXT, primary key | A random id (12 hex characters): it says nothing about the person. Profiles of older releases had one made from the name, until they were imported |
| `data` | TEXT, not null | The profile as JSON: `Profile` in [`shared/types.ts`](../shared/types.ts) (name, area, the jobs to look for, filters, Telegram choices, the home's coordinates, the CVs' paths) |
| `legacy_id` | TEXT | The id the profile had as a file in `private/profiles/` (made from the name), if it was imported from one: a file is never imported twice, and Telegram buttons sent before still work |
| `created_at` | TEXT, not null | When it was made (or imported) |
| `updated_at` | TEXT, not null | When it was last saved |
| `user_id` | TEXT, → users.id (on delete set null) | Whose the profile is, with `AUTH_MODE=household` (null: nobody's, only admins see it). The first person signed in gets the profiles that exist, a new profile is its maker's, and «Persone» in Impostazioni moves it |

### `cv_files`

The text read from each CV of a profile, so a PDF is read once (pdf.js, `pdf.ts`) and not at every scoring; one that
can't be read is kept as no text (uploaded again, it is read again). The PDFs stay in `private/`. Only the profile's
AI reads the text: the one on this computer, or the AI on the internet the profile chose.

| Column | Type | Meaning |
|---|---|---|
| `profile_id` | TEXT, part of the primary key | The profile |
| `file` | TEXT, part of the primary key | The CV's path inside `private/`, as in the profile's `cvFiles` (a CV taken off the profile loses its row) |
| `text` | TEXT, not null | The text read from it |
| `chars` | INTEGER, not null | Its characters, spaces collapsed (0: a scanned PDF the AI can't read) |
| `added_at` | TEXT, not null | When it was read |

### `users`

The people of the household who can sign in, with `AUTH_MODE=household` (`db/users.ts`, `auth.ts`). Empty
without it.

| Column | Type | Meaning |
|---|---|---|
| `id` | TEXT, primary key | A random id (12 hex characters), in the session and in `profiles.user_id` |
| `name` | TEXT, not null | The name shown on «Chi sei?» (at most 40 characters, one per home: the comparison ignores case) |
| `pin_hash` | TEXT | The PIN's argon2id hash in PHC form (`$argon2id$v=19$m=19456,t=2,p=1$salt$hash`); null: no PIN, the name alone signs in (from this computer, or as a member from another device) |
| `role` | TEXT, not null | `admin` (Impostazioni, Stato, «Persone»; there is always one) or `member` (Annunci and Profilo) |
| `created_at` | TEXT, not null | When the person was added |
| `updated_at` | TEXT, not null | When their name, role or PIN last changed |

### `sessions`

The devices signed in (`auth.ts`): the browser keeps a cookie, this table only its hash. A session ends with «Esci»,
when the person's PIN changes or is taken away (their other devices), when the person is removed, or when it expires
(the daily clean-up deletes it).

| Column | Type | Meaning |
|---|---|---|
| `token_hash` | TEXT, primary key | The SHA-256 of the cookie's random token (256 bits): the token itself is only in the browser |
| `user_id` | TEXT, not null, → users.id (on delete cascade) | Who is signed in with it |
| `created_at` | TEXT, not null | When the device signed in |
| `expires_at` | TEXT, not null | When it stops working: 60 days (`SESSION_DAYS`) after it was last renewed |
| `renewed_at` | TEXT, not null | When it was last made to last longer: at most once a day, when the device is used |

Indexes: `idx_sessions_user` (user_id).

### `place_reports`

«Posizione sbagliata?» reports (`db/placeReports.ts`, #110): a person says a workplace, its km or its bus time is
wrong. Each keeps what the card showed then (from what is stored, as `workplaceOf`), so the cases can be grouped by
cause; Stato lists the open ones to admins. A new report of a job with one open adds to it: what is wrong adds up, a
new address or note replaces the old one, what was used stays the first. Only on this computer; the home's position
is never copied.

| Column | Type | Meaning |
|---|---|---|
| `id` | INTEGER, primary key | The report |
| `profile_id` | TEXT, not null | The profile it was made for (`profiles.id`): deleting the profile deletes its reports |
| `job_id` | TEXT, not null | The job (`jobs.id`); no foreign key: the report outlives the posting, with copies of what it needs |
| `created_at` | TEXT, not null | When it was made |
| `wrong_place` | INTEGER, not null, default 0 | 1: the workplace itself is wrong |
| `wrong_km` | INTEGER, not null, default 0 | 1: the km from home are wrong |
| `wrong_bus` | INTEGER, not null, default 0 | 1: the bus (or walking) minutes are wrong |
| `right_address` | TEXT | The right address, if the person knew it (also saved as the job's `matches.work_address`) |
| `note` | TEXT | What else the person said, if anything |
| `title` | TEXT, not null | Copy: the posting's title |
| `company` | TEXT | Copy: the company as the source named it |
| `location` | TEXT | Copy: the place as the source wrote it |
| `work_source` | TEXT | Where the workplace the app used came from: `manual`, `company`, `posting`, `site` (the address on the employer's website), `branch`, `place` (the district or village the posting names) or `town` (the town's centre); null: none |
| `work_address` | TEXT | Its address, or the name of the place for `place` and `town` |
| `work_lat` | REAL | Its position (a workplace, never the home) |
| `work_lon` | REAL | Its position |
| `work_approximate` | INTEGER | 1: only an area, or a street without a house number |
| `place_name` | TEXT | Copy: the district or village the posting names (`jobs.place_name`), if any |
| `lookup_v` | INTEGER | The version of the map lookup that placed the company or its branch (`companies.lookup_v`), for those two |
| `distance_km` | REAL | Copy: the distance stored (`matches.distance_km`); the card hides it for the centre of the home's own town near home |
| `distance_precise` | INTEGER | Copy: 1 when it was measured to the workplace, 0 to a centre («circa») |
| `bus_minutes` | INTEGER | Copy: the bus (or walking) minutes the card showed, if any |
| `bus_walk` | INTEGER | Copy: 1 when those minutes were on foot |
| `home_point` | TEXT | How the home's point was placed then: `pinned` (by the person), or the lookup's `house`, `street` or `area`, `unknown` for an older lookup; never where |
| `closed_at` | TEXT | When it was looked at in Stato (null: open); deleted 90 days after |

Indexes: `place_reports_profile` (profile_id, job_id).

### `profile_ai`

| Column | Type | Meaning |
|---|---|---|
| `profile_id` | TEXT, primary key, → profiles.id (on delete cascade) | A profile that chose the AI on the internet (`cloudAi.ts`); a profile without a row uses the AI on this computer |
| `provider` | TEXT, not null | Whose AI: `anthropic` (Claude) or `deepseek` |
| `model` | TEXT, not null | The model chosen, one of `CLOUD_MODELS` in [`shared/cloudAi.ts`](../shared/cloudAi.ts) |
| `key_sealed` | TEXT, not null | The person's API key, sealed with AES-256-GCM (`secretBox.ts`) by a key kept in `private/.secret-box.key`, never in the database or its copies; never sent to the browser. Empty with the household's key |
| `key_hint` | TEXT, not null | The key's last 4 characters, to recognise it in Profilo (empty with the household's key: Profilo shows that one's) |
| `problem` | TEXT | Why the last call failed because of the key, the credit or the model (Italian, shown in Profilo and Stato); the profile's work waits 30 minutes before one more try. NULL: it works |
| `problem_at` | TEXT | When that happened |
| `updated_at` | TEXT, not null | When the model or the key last changed |
| `key_from` | TEXT, not null, default 'own' | Whose key the requests go with: `own` (the one in `key_sealed`) or `household` (the one in `household_ai`, while the profile is in `household_ai_grants`) |

### `ai_usage`

The calls to the AI on the internet, counted for Profilo and Stato. They stay when the profile goes back to the
AI on this computer, and go with the profile.

| Column | Type | Meaning |
|---|---|---|
| `day` | TEXT, part of the primary key | The local day (YYYY-MM-DD) |
| `profile_id` | TEXT, part of the primary key | The profile the calls were for |
| `model` | TEXT, part of the primary key | The model asked |
| `calls` | INTEGER, not null, default 0 | Answers received that day, refused ones included |
| `input` | INTEGER, not null, default 0 | Input tokens at the full price |
| `output` | INTEGER, not null, default 0 | Output tokens (any reasoning included) |
| `cache_read` | INTEGER, not null, default 0 | Input tokens read from the prompt cache (the instructions, the profile and the CV, sent again for each posting) |
| `cache_write` | INTEGER, not null, default 0 | Input tokens written to the prompt cache |
| `cost` | REAL, not null, default 0 | What they cost in US dollars, at the list prices in `shared/cloudAi.ts` |

### `household_ai`

The household's keys for the AI on the internet, one for each company, set by an admin in Impostazioni → «AI su
internet» (#133, #187). Deleted, the profiles that used it go back to the AI on this computer.

| Column | Type | Meaning |
|---|---|---|
| `provider` | TEXT, primary key | Whose AI the key is for: `anthropic` (Claude) or `deepseek` |
| `key_sealed` | TEXT, not null | The key, sealed as in `profile_ai`; never sent to the browser |
| `key_hint` | TEXT, not null | Its last 4 characters, shown in Impostazioni and in the Profilo of the profiles that use it |
| `updated_at` | TEXT, not null | When it was last set |

### `household_ai_grants`

The profiles an admin lets use the household's keys (one leave for both). Allowed is not chosen: each profile still chooses in Profilo.
Taken away, a profile that used it goes back to the AI on this computer.

| Column | Type | Meaning |
|---|---|---|
| `profile_id` | TEXT, primary key, → profiles.id (on delete cascade) | The profile allowed; deleted with it |
| `granted_at` | TEXT, not null | When the admin allowed it |
| `monthly_limit` | REAL | The most the profile's use of the household's keys may cost in a calendar month, in dollars as `ai_usage.cost` counts them (NULL: no limit); at it the profile's AI work waits until the 1st |

### `cv_docs`

| Column | Type | Meaning |
|---|---|---|
| `profile_id` | TEXT, primary key | The profile whose CV it is (#264); deleted with it (`forgetProfileRows`) |
| `doc` | TEXT, not null | «Il tuo CV»: the CV as fields (JSON `CvDoc`: contacts, presentation, experiences and their points, education, languages, licences, availability, template, colour, headings' language), each part markable as left out of the PDF |
| `updated_at` | TEXT, not null | When it was last saved |

### `ai_limits`

| Column | Type | Meaning |
|---|---|---|
| `profile_id` | TEXT, primary key, → profiles.id (on delete cascade) | The profile whose own key it limits; deleted with it, kept when the profile goes back to the local AI |
| `monthly` | REAL, not null | The most its own key may cost in a calendar month, in dollars as `ai_usage.cost` counts them; at it the profile's AI work waits until the 1st |
| `updated_at` | TEXT, not null | When the person last set it |

### `notifications`

| Column | Type | Meaning |
|---|---|---|
| `id` | INTEGER, primary key | The row, as the bell's list and «letta» name it |
| `profile_id` | TEXT, → profiles.id (on delete cascade) | The profile it is about, seen by that profile's person; NULL: for whoever manages Job Radar (a new version, a problem) |
| `kind` | TEXT, not null | `postings` (annunci nuovi from the alert score), `follow-up` (an application to follow up), `interview` (one coming, or how it went), `update` (a new version) or `problem` |
| `key` | TEXT, not null | What the row is about, unique per profile (or among those of none), so the same thing isn't told twice: `update:v0.61.0`, `follow-up:<job>:<last reminder>`, `interview:<job>:<its time>:<reminder>` (each takes the place of the one before), `problem:<problem>:<start>` |
| `text` | TEXT, not null | Italian, as the bell lists it («3 annunci nuovi da 80 in su»); a `postings` row's is written again as it grows |
| `count` | INTEGER, not null, default 1 | How many postings a `postings` row counts: it grows until the row is read, then a new row starts |
| `target` | TEXT | A follow-up's or an interview's job id (the click opens it in «Candidature»), a problem's key as Stato has it (`llm`, `source:jooble`…) to tell when it ends |
| `created_at` | TEXT, not null | When the row was written |
| `updated_at` | TEXT, not null | When it last grew (a `postings` row) or was written: the list's order, newest first |
| `read_at` | TEXT | When it was read (a click on it, or «Segna tutto come letto»); NULL: unread, counted on the bell. Rows read 30 days ago go, any row after 90 |
| `ended_at` | TEXT | A problem that is over («risolto»); one back within the hour opens its row again |

Indexes: `notifications_key` (profile_id, key), unique; `notifications_manage_key` (key), unique; `notifications_updated` (updated_at).

### `profile_photos`

| Column | Type | Meaning |
|---|---|---|
| `profile_id` | TEXT, primary key | The profile |
| `jpeg` | BLOB, not null | Its photo (#337): a square JPEG of 64 to 512 points, without hidden data (`photo.ts`) |
| `updated_at` | TEXT, not null | When it was saved |

### `career`

| Column | Type | Meaning |
|---|---|---|
| `profile_id` | TEXT, primary key | The profile whose pay it is (#338); deleted with it (`forgetProfileRows`) |
| `doc` | TEXT, not null | «La mia carriera»: JSON `Career`: each pay (its job in «Il tuo CV» by id, with the name kept for when the CV loses it; the month it starts; gross a year, or net a month and how many times; hours a week), the kind of work and the age for the averages |
| `updated_at` | TEXT, not null | When it was last saved |

<!-- end generated:schema -->
