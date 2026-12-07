# Job Radar

Open-source (MIT) job-alert tool for Italian job seekers. It polls job sources, filters by rules, scores each posting against a candidate profile and CV with a **local** LLM, shows them in a local web UI and can post the best ones to a private Telegram channel. Runs on the user's own PC; nothing personal leaves it. The owner's own install serves one candidate (office roles first, retail second): their profile lives in `private/`, never in the code. See `docs/architecture.md` for how it is built.

Keep the code generic: no names, places or preferences of a specific candidate in code, prompts or defaults (they belong in the profile). Italian wording is gender-neutral: role names with "/a" ("Segretario/a"), and the profile's name or impersonal phrasing instead of "la candidata".

## Language

- Code, comments, commit messages, docs: **English**.
- UI text, Telegram messages, LLM reasons: **Italian** (the users are Italian and often not technical).
- The owner chats in Italian.

## Layout and docs

The docs are in `docs/` (index: `docs/README.md`): read the page for the area you touch. The module map of `apps/server/src`, `apps/web/src` and `shared/` is in `docs/architecture.md`, the tables and columns in `docs/data-model.md`, the routes and live events in `docs/api.md`. The rules that matter when changing code:

- `apps/server` runs **directly by Node 24 type stripping** (no build): only erasable TS syntax (no enums, namespaces, parameter properties). `app.ts` (`buildApp()`) starts no loops, so tests use `inject`; `index.ts` listens, then starts the loops.
- `apps/desktop` (#113): a Tauri shell in Rust that runs the one-file server (`scripts/bundle-server.ts`) with a copy of Node; not an npm workspace (its CLI: `npm ci --prefix apps/desktop`). `npm run build:desktop` builds it; on Linux it needs the libraries in `docs/install.md`.
- `apps/web`: React + Vite, plain CSS with tokens; logic in `lib/`, out of the components, so it can be tested. Its tests are in `apps/web/test` (`node --test` like the server's, no browser and no new test libraries: a test stubs the browser global it needs, `tsx-loader.ts` renders a component to HTML); `apps/server/test` keeps the server's and `shared/`'s.
- `shared/` is imported by both apps by relative path. Keep server and web in sync through it; don't duplicate thresholds or labels. A new or changed route gets its entry in `ApiRoutes` (`shared/api.ts`), a new live event in `ServerEvents`.
- Database: a schema change (or a one-time update of stored rows) is a new numbered step at the end of `MIGRATIONS` in `db/migrations.ts`, never an edit to a released one; `test/upgrade.test.ts` proves old databases still upgrade to the same schema as a new one.
- **Docs follow the code** in the same commit or pull request: a change updates its page (the table in `docs/contributing.md`, «Keeping the docs current»). After changing a route, a live event or a migration, run `npm run docs` (it regenerates the reference parts of `docs/api.md` and `docs/data-model.md`) and write the meaning of each new column; `npm test` fails on stale generated docs, a column without a meaning, or a broken link between pages. Keep the README short (about 120 lines): details go in `docs/`.

## Private data (never commit, never send to third parties)

- `private/` (CVs, `profiles/*.json` incl. the home address and coordinates) and `data/` (SQLite DB, timetable PDFs and derived data) are git-ignored.
- `.env` holds secrets (Telegram token, Jooble key, UI password): never print their values.
- The CV text goes only to the local LLM, or to Anthropic or DeepSeek for a profile that chose Claude or DeepSeek on the internet (opt-in per profile, the person's own key or, for Claude, the household's, sealed: `cloudAi.ts`). The home address is looked up once on OpenStreetMap when it is set; after that the address and its coordinates stay in the profile, locally (and in its backups), and distances and routing are computed here. Company names, workplace addresses, town and bus-stop names may go to OpenStreetMap (background lookups at most one every 15 s); company names (and the job's town) to Wikipedia and, with the user's key, Brave Search (results not stored, only the summary); the company's own site and the original posting page (never Jooble's or LinkedIn's, nor freehire's or Adzuna's click-counting links) are read once, with the project User-Agent, through `safeFetch`. Telegram receives the alerts (brief mode, the default for new profiles: no AI reasons). The Mobility Database (`files.mobilitydatabase.org`) gives its catalogue and the bus timetables chosen in Impostazioni → «Autobus» (downloaded whole and filtered here, so the home's position isn't sent; checked once a week). GitHub is asked once a day (6 hours later after a failure), and on «Controlla adesso» at most once a minute, for the latest release's number (`updates.ts`; `UPDATE_CHECK=false` turns it off), and the desktop app downloads the new version from the release only when «Aggiorna ora» is pressed (installed only if signed with the project's key). Keep `docs/privacy.md` (and the README's «Privacy in short» when it changes) in sync with any new outbound request.

## Running

- Runs with Docker Compose (host networking): `app` (UI at http://127.0.0.1:4317, no password from this PC) and `llm` = a pinned llama.cpp CUDA `llama-server` build on 127.0.0.1:8080 (Qwen3.5 9B from `LLM_MODELS_DIR`, unloads after 5 idle minutes), non-root, requests need `LLM_API_KEY` from `.env`. The systemd units in `deploy/` are unmaintained; never run both (same ports). Containers run in `TZ` (Europe/Rome by default).
- After any code change (server or web): `APP_VERSION=$(git describe --tags --abbrev=0) docker compose --profile llm up -d --build` (the image holds the code and the built UI; `./scripts/start.sh` does the same for new installs). Always run `npm run typecheck` and `npm test` (each runs both workspaces) before committing; after changing the scoring prompt, `judge.ts`, `rater.ts` or `facts.ts`, run `npm run eval` (bump `PROMPT_VERSION`; `--save-baseline` when the new results are the reference); after changing `embeddings.ts` or how the taste examples are picked, `npm run eval:examples`.
- Logs: `docker compose logs -f app` (or `llm`).
- Don't trigger Telegram sends, resends or source polls (`POST /api/poll`) just to test: alerts are live on a real channel, and LinkedIn rate-limits quickly (persistent cooldown in the `settings` table). Rescoring (`POST /api/profiles/:id/rescore`) re-queues every job on the LLM: only when scoring logic changed.

## Sources etiquette

- Indeed is deliberately not used (bot check: we never bypass bot protection).
- LinkedIn: off by default (`LINKEDIN_ENABLED=true` in `.env` turns it on, Impostazioni overrides it). The owner's install has it on in `.env` but off in Impostazioni since 2 Dec 2026 (decision in #16, numbers in #57). Public logged-out pages only, low frequency, backs off on 429/999/403/authwall.
- Jooble: Italian key, host `it.jooble.org`; searches spaced 3-4 s apart (it answers 429 to bursts).
- freehire.me: public API, no key, on by default; keyless use is allowed for personal, self-run tools. Skip its LinkedIn-, Indeed- and Adzuna-sourced postings (other job sites too when Impostazioni asks for company pages only). Identify with the project User-Agent. `/agent/jobs/search` gives the whole description (`/jobs/search` only a preview). Its `apply_url` is a click-counting redirect: `src=api` in the app, `src=telegram` in messages, never fetched by the app (nor Adzuna's links).
- ClicLavoro Veneto: the Veneto job centres' public offers page (`cpi-lavoratore.cliclavoroveneto.it`, no login, `robots.txt` allows it), off by default (switch in Impostazioni) until the owner sends the courtesy note (#117); only for profiles near Veneto, every 6 hours, 4-6 s apart; the page of each offer still in «Da vedere» or «Salvati» is read once a day to see whether it closed; every posting cites «Regione del Veneto, www.cliclavoroveneto.it».
- Adzuna: official API, optional (keys in Impostazioni or `.env`), at most 80 calls a day (the free plan allows 2500 a month); its terms ask for the link to Adzuna wherever its postings appear (`SOURCES` in `shared/sources.ts` drives it). New sources: `apps/server/src/sources/README.md`; each source's details: `docs/sources.md`.
- Subito, Bakeca and Indeed actively block automated clients (403, bot checks): never crawl them.

## Commits and releases

- Conventional Commits enforced by commitlint (husky `commit-msg` hook): types feat, fix, hotfix, refactor, test, chore, docs, style, perf, ci, build, release, revert; **subject all lower case**; header ≤ 100 chars. End messages with the Co-Authored-By line.
- Avoid `!` / `BREAKING CHANGE` unless really intended: it bumps the major version.
- Every push to `main` runs the checks of `.github/workflows/release.yml`; a release is made only by hand (#143): Actions → Release → «Run workflow» on `main` (or `gh workflow run release.yml --ref main`, only when the owner asks). semantic-release then tags `vX.Y.Z` and creates the GitHub release from every commit since the last one (feat → minor, fix → patch); the same run publishes the Docker image and attaches the desktop installers (`desktop.yml`). `package.json` versions are not bumped; the app reads the latest git tag (`git fetch --tags` after a release, then restart).
- Every issue and pull request has an assignee from the moment it is created or taken (`--assignee m-bonanno` for work done by Claude, agents included; `gh pr edit` fails on this repo, use `gh api -X POST repos/m-bonanno/job-radar/issues/<n>/assignees -f 'assignees[]=m-bonanno'`), and a pull request carries its issue's labels.
- **Don't push to `main` yourself** (it is protected: only pull requests whose checks pass and that the owner approved, #146), and don't start a release unless the owner asks. The owner's own pull requests (yours included) can't be approved by their author: once the owner says to merge, wait for the checks, then `gh pr merge <n> --squash --admin`.
- Keep `conventional-changelog-conventionalcommits` on `^9` (v10 breaks semantic-release 25's notes).
