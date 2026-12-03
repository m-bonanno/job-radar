# Job Radar

Open-source (MIT) job-alert tool for Italian job seekers. It polls job sources, filters by rules, scores each posting against a candidate profile and CV with a **local** LLM, shows them in a local web UI and can post the best ones to a private Telegram channel. Runs on the user's own PC; nothing personal leaves it. The owner's own install serves one candidate (office roles first, retail second): their profile lives in `private/`, never in the code. See README.md for the architecture.

Keep the code generic: no names, places or preferences of a specific candidate in code, prompts or defaults (they belong in the profile). Italian wording is gender-neutral: role names with "/a" ("Segretario/a"), and the profile's name or impersonal phrasing instead of "la candidata".

## Language

- Code, comments, commit messages, docs: **English**.
- UI text, Telegram messages, LLM reasons: **Italian** (the users are Italian and often not technical).
- The owner chats in Italian.

## Layout

- `apps/server/src` — Fastify + `node:sqlite`, run **directly by Node 24 type stripping** (no build): only erasable TS syntax (no enums, namespaces, parameter properties). Key files: `index.ts` (start: listens, then the background loops), `app.ts` (`buildApp()`: hooks, `routes/*.ts`, the built UI; no loops, so tests use `inject`), `status.ts` (what «Stato» shows), `access.ts` (host allowlist, CSRF checks, LAN Basic auth), `pipeline.ts` (polling + scorer loop + alerts), `db.ts` (re-exports `db/`: `connection.ts` opening and the copy before an upgrade, `migrations.ts` numbered schema steps, `jobs.ts`, `matches.ts`, `matchView.ts` the UI's Match, lists and archive, `companies.ts`, `places.ts`, `workplace.ts`, `sources.ts`, `stats.ts`, `settings.ts` with the registry of per-profile keys and per-period counters, `backups.ts`, `prune.ts` the daily clean-up), `scorer.ts` (llama-server, JSON-schema output; `PROMPT_VERSION`), `judge.ts` (evidence + LLM + fixed rules: anonymous postings, `rater.ts` text aimed at the AI), `filters.ts`, `company.ts` / `geo.ts` (OpenStreetMap Nominatim, cached, shared 1 req/s throttle; the home's coordinates), `about.ts` (who the employer is: website, Wikipedia, Brave), `albo.ts` (`npm run albo:update`: the dated snapshot of the ministry's Albo informatico in `shared/agencies.ts`, by hand), `companyRefresh.ts` (companies searched again from Impostazioni), `facts.ts` (pay, CCNL, contract, hours read from the posting), `workplace.ts` (where the work is, for «Come arrivare»), `letter.ts` (cover letters), `manual.ts` (postings added by hand), `areas.ts` (districts and nearby towns, Overpass), `models.ts` (AI models downloaded from the app), `settings.ts` (keys and switches set in the UI, stored in the DB), `progress.ts` (the AI's rounds, for the progress bar), `telegram.ts` / `messages.ts` / `bot.ts` (sending, message text, buttons via getUpdates, daily summary, follow-ups, resending), `applications.ts`, `health.ts` (problems for Stato, Telegram warnings, weekly summary), `net.ts` (`safeFetch`: public addresses only, checked again when connecting, for any URL taken from a posting), `time.ts` (local time, `TZ`), `profiles.ts` (validation, atomic writes), `sources/` (jooble, linkedin, freehire, page.ts for links added by hand), `transit/` (bus timetables and routing). `eval/` holds the scoring eval (`npm run eval`, invented postings, `baseline.json`).
- `apps/web/src` — React + Vite, plain CSS with tokens (`styles/tokens.css`, `base.css`, `app.css`); feature folders `jobs/`, `profile/`, `settings/`, `status/`, shared `components/`; `hooks/useLiveData.ts` (single SSE connection), `lib/` (logic kept out of the components, so it can be tested). Its tests are in `apps/web/test` (`node --test` like the server's, no browser and no new test libraries: a test stubs the browser global it needs, `tsx-loader.ts` renders a component to HTML); `apps/server/test` keeps the server's and `shared/`'s.
- `shared/` — imported by both apps by relative path: `types.ts`, `api.ts` (the live events and their data, `broadcast` / `onServerEvent`), `rules.ts` (thresholds, labels, helpers, `filterText` for the filters' reasons), `agencies.ts` (generated: the Albo snapshot `isAuthorizedAgency` reads), `pay.ts` (pay as written or estimated from the CCNL), `sources.ts` (names and the attribution a source asks for), `activity.ts` (the strip's line), `contacts.ts`, `suggestions.ts`. Keep server and web in sync through these; don't duplicate thresholds or labels.
- Database: a schema change (or a one-time update of stored rows) is a new numbered step at the end of `MIGRATIONS` in `db/migrations.ts`, never an edit to a released one; `test/upgrade.test.ts` proves old databases still upgrade to the same schema as a new one.
- `deploy/` — systemd **user** units (`job-radar`, `job-radar-llm`) and `install.sh`.

## Private data (never commit, never send to third parties)

- `private/` (CVs, `profiles/*.json` incl. the home address and coordinates) and `data/` (SQLite DB, timetable PDFs and derived data) are git-ignored.
- `.env` holds secrets (Telegram token, Jooble key, UI password): never print their values.
- The CV text goes only to the local LLM. The home address is looked up once on OpenStreetMap when it is set; after that only its coordinates are kept, locally, and distances and routing are computed here. Company names, workplace addresses, town and bus-stop names may go to OpenStreetMap (background lookups at most one every 15 s); company names (and the job's town) to Wikipedia and, with the user's key, Brave Search (results not stored, only the summary); the company's own site and the original posting page (never Jooble's or LinkedIn's, nor freehire's or Adzuna's click-counting links) are read once, with the project User-Agent, through `safeFetch`. Telegram receives the alerts (brief mode, the default for new profiles: no AI reasons). Keep README's «Privacy» section in sync with any new outbound request.

## Running

- Runs with Docker Compose (host networking): `app` (UI at http://127.0.0.1:4317, no password from this PC) and `llm` = a pinned llama.cpp CUDA `llama-server` build on 127.0.0.1:8080 (Qwen3.5 9B from `LLM_MODELS_DIR`, unloads after 5 idle minutes), non-root, requests need `LLM_API_KEY` from `.env`. The systemd units in `deploy/` are unmaintained; never run both (same ports). Containers run in `TZ` (Europe/Rome by default).
- After any code change (server or web): `APP_VERSION=$(git describe --tags --abbrev=0) docker compose --profile llm up -d --build` (the image holds the code and the built UI; `./scripts/start.sh` does the same for new installs). Always run `npm run typecheck` and `npm test` (each runs both workspaces) before committing; after changing the scoring prompt, `judge.ts`, `rater.ts` or `facts.ts`, run `npm run eval` (bump `PROMPT_VERSION`; `--save-baseline` when the new results are the reference).
- Logs: `docker compose logs -f app` (or `llm`).
- Don't trigger Telegram sends, resends or source polls (`POST /api/poll`) just to test: alerts are live on a real channel, and LinkedIn rate-limits quickly (persistent cooldown in the `settings` table). Rescoring (`POST /api/profiles/:id/rescore`) re-queues every job on the LLM: only when scoring logic changed.

## Sources etiquette

- Indeed is deliberately not used (bot check: we never bypass bot protection).
- LinkedIn: off by default (`LINKEDIN_ENABLED=true` in `.env` turns it on, Impostazioni overrides it). The owner's install has it on in `.env` but off in Impostazioni since 2 Dec 2026 (decision in #16, numbers in #57). Public logged-out pages only, low frequency, backs off on 429/999/403/authwall.
- Jooble: Italian key, host `it.jooble.org`; searches spaced 3-4 s apart (it answers 429 to bursts).
- freehire.me: public API, no key, on by default; keyless use is allowed for personal, self-run tools. Skip its LinkedIn-sourced postings. Identify with the project User-Agent. `/agent/jobs/search` gives the whole description (`/jobs/search` only a preview). Its `apply_url` is a click-counting redirect: `src=api` in the app, `src=telegram` in messages, never fetched by the app (nor Adzuna's links).
- Adzuna: official API, optional (keys in Impostazioni or `.env`), at most 80 calls a day (the free plan allows 2500 a month); its terms ask for the link to Adzuna wherever its postings appear (`SOURCES` in `shared/sources.ts` drives it). New sources: `apps/server/src/sources/README.md`.
- Subito, Bakeca and Indeed actively block automated clients (403, bot checks): never crawl them.

## Commits and releases

- Conventional Commits enforced by commitlint (husky `commit-msg` hook): types feat, fix, hotfix, refactor, test, chore, docs, style, perf, ci, build, release, revert; **subject all lower case**; header ≤ 100 chars. End messages with the Co-Authored-By line.
- Avoid `!` / `BREAKING CHANGE` unless really intended: it bumps the major version.
- Every push to `main` runs `.github/workflows/release.yml`: typecheck + build, then semantic-release tags `vX.Y.Z` and creates the GitHub release (feat → minor, fix → patch). `package.json` versions are not bumped; the app reads the latest git tag (`git fetch --tags` after a release, then restart).
- Every issue and pull request has an assignee from the moment it is created or taken (`--assignee m-bonanno` for work done by Claude, agents included; `gh pr edit` fails on this repo, use `gh api -X POST repos/m-bonanno/job-radar/issues/<n>/assignees -f 'assignees[]=m-bonanno'`), and a pull request carries its issue's labels.
- **Don't push yourself**: the owner runs `git push` (pushing to main publishes a release). Commit locally and ask.
- Keep `conventional-changelog-conventionalcommits` on `^9` (v10 breaks semantic-release 25's notes).
