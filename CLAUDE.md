# Job Radar

Open-source (MIT) job-alert tool for Italian job seekers. It polls job sources, filters by rules, scores each posting against a candidate profile and CV with a **local** LLM, shows them in a local web UI and can post the best ones to a private Telegram channel. Runs on the user's own PC; nothing personal leaves it. The owner's own install serves one candidate (office roles first, retail second): their profile lives in `private/`, never in the code. See `docs/architecture.md` for how it is built.

Keep the code generic: no names, places or preferences of a specific candidate in code, prompts or defaults (they belong in the profile). Italian wording is gender-neutral: role names with "/a" ("Segretario/a"), and the profile's name or impersonal phrasing instead of "la candidata".

## Commands

```bash
npm run dev:server     # API server
npm run dev:web        # web UI (Vite)
npm run typecheck && npm test   # both workspaces; run before committing
npm run docs           # regenerate docs/api.md and docs/data-model.md
```

## Language

- Code, comments, commit messages, docs: **English**.
- UI text, Telegram messages, LLM reasons: **Italian** (the users are Italian and often not technical).
- The owner chats in Italian.

## Layout and docs

The docs are in `docs/` (index: `docs/README.md`): read the page for the area you touch. The module map of `apps/server/src`, `apps/web/src` and `shared/` is in `docs/architecture.md`, the tables and columns in `docs/data-model.md`, the routes and live events in `docs/api.md`. The rules that matter when changing code:

- `apps/server` runs **directly by Node 24 type stripping** (no build): only erasable TS syntax (no enums, namespaces, parameter properties). `app.ts` (`buildApp()`) starts no loops, so tests use `inject`; `index.ts` listens, then starts the loops.
- `apps/desktop` (#113): a Tauri shell in Rust that runs the one-file server (`scripts/bundle-server.ts`) with a copy of Node, and ships llama.cpp for the AI (#370: `engine.ts`, the same build as `docker-compose.yml`); not an npm workspace (its CLI: `npm ci --prefix apps/desktop`). `npm run build:desktop` builds it; on Linux it needs the libraries in `docs/install.md`.
- `apps/web`: React + Vite, plain CSS with tokens, on ViraUI's theme and controls (#289: `docs/architecture.md`, «ViraUI»). **Nothing in the interface is made by hand**: load the skill `viraui-design` before any change to a page and follow it, its plan before the code and its final check included (`docs/contributing.md`, «The interface»). Every control, link, menu, window and layout is a ViraUI component with its own props; our own CSS only where ViraUI has nothing for it, and the pull request says which and why. Logic in `lib/`, out of the components, so it can be tested. Its tests are in `apps/web/test` (`node --test` like the server's, no browser and no new test libraries: a test stubs the browser global it needs, `tsx-loader.ts` renders a component to HTML); `apps/server/test` keeps the server's and `shared/`'s.
- `shared/` is imported by both apps by relative path. Keep server and web in sync through it; don't duplicate thresholds or labels. A new or changed route gets its entry in `ApiRoutes` (`shared/api.ts`), a new live event in `ServerEvents`.
- Database: a schema change (or a one-time update of stored rows) is a new numbered step at the end of `MIGRATIONS` in `db/migrations.ts`, never an edit to a released one; `test/upgrade.test.ts` proves old databases still upgrade to the same schema as a new one.
- **Docs follow the code** in the same commit or pull request: a change updates its page (the table in `docs/contributing.md`, «Keeping the docs current»). After changing a route, a live event or a migration, run `npm run docs` (it regenerates the reference parts of `docs/api.md` and `docs/data-model.md`) and write the meaning of each new column; `npm test` fails on stale generated docs, a column without a meaning, or a broken link between pages. Keep every page short, the README first (under 100 lines, one picture: what the app looks like is for the demo to show): say once what neither the screen nor the code already says.
- **Nothing stays behind.** Before opening a pull request, look for what the change has made old, everywhere: `git grep` the old name, words, number or picture, then go through the table in `docs/contributing.md`, «Keeping the docs current», which also lists what is outside the repository (the owner's to change: tell them). **The demo on the [project's page](https://m-bonanno.github.io/job-radar/) shows the app as it is**: whoever adds or changes something one can see tries it there too (`npm run build:site`), in the same pull request. It is published again with each release.

## Private data (never commit, never send to third parties)

- `private/` (CVs, `profiles/*.json` incl. the home address and coordinates) and `data/` (SQLite DB, timetable PDFs and derived data) are git-ignored.
- `.env` holds secrets (Telegram token, Jooble key, UI password): never print their values.
- The CV text goes only to the local LLM, or to an AI on the internet that a profile chose (Anthropic or DeepSeek, opt-in per profile: `cloudAi.ts`). The home address goes to OpenStreetMap until it is found; after that it leaves only in a map link that the person opens or sends, and routing is computed here.
- Every outbound request is listed in `docs/privacy.md`, and the README's «Privacy» names the main ones. A new outbound request goes into the page in the same pull request, and into the README when it is of a new kind.

## Running

- Runs with Docker Compose (host networking): `app` (UI at http://127.0.0.1:4317, no password from this PC) and `llm` = a pinned llama.cpp CUDA `llama-server` build on 127.0.0.1:8080 (the model chosen in Impostazioni, from `LLM_MODELS_DIR`, unloads after 5 idle minutes), non-root, requests need `LLM_API_KEY` from `.env`. The systemd units in `deploy/` are unmaintained; never run both (same ports). Containers run in `TZ` (Europe/Rome by default).
- After any code change (server or web): `APP_VERSION=$(git describe --tags --abbrev=0) docker compose --profile llm up -d --build` (the image holds the code and the built UI; `./scripts/start.sh` does the same for new installs). Always run `npm run typecheck` and `npm test` (each runs both workspaces) before committing; after changing the scoring prompt, `judge.ts`, `rater.ts` or `facts.ts`, run `npm run eval` (bump `PROMPT_VERSION`; `--save-baseline` when the new results are the reference); after changing `embeddings.ts` or how the taste examples are picked, `npm run eval:examples`.
- Logs: `docker compose logs -f app` (or `llm`).
- Don't trigger Telegram sends, resends or source polls (`POST /api/poll`) just to test: alerts are live on a real channel, and LinkedIn rate-limits quickly (persistent cooldown in the `settings` table). Rescoring (`POST /api/profiles/:id/rescore`) re-queues every job on the LLM: only when scoring logic changed.

## Sources etiquette

Per-source details and what each one receives: `docs/sources.md` and `docs/privacy.md`. The rules that bind code changes:

- Indeed, Subito and Bakeca are never used or crawled: they block automated clients, and we never bypass bot protection.
- LinkedIn: off by default (`LINKEDIN_ENABLED=true` in `.env` turns it on, Impostazioni overrides it). The owner's install has it on in `.env` but off in Impostazioni since 2 Dec 2026 (decision in #16, numbers in #57). Public logged-out pages only; back off on 429/999/403/authwall.
- Jooble: Italian key, host `it.jooble.org`; searches spaced 3-4 s apart (it answers 429 to bursts).
- freehire.me: public API, keyless use allowed for self-run tools. Identify with the project User-Agent. The postings it takes from LinkedIn come in, those from Indeed and Adzuna don't. Its `apply_url` is a click-counting redirect, never fetched by the app; the same goes for Adzuna's links.
- ClicLavoro Veneto: off by default until the owner sends the courtesy note (#117); only for profiles near Veneto; every posting cites «Regione del Veneto, www.cliclavoroveneto.it».
- Adzuna: official API, optional keys, at most 80 calls a day; its terms require the link to Adzuna wherever its postings appear (`SOURCES` in `shared/sources.ts` drives it).
- New sources: `apps/server/src/sources/README.md`.

## Commits and releases

- [Conventional Commits](https://www.conventionalcommits.org) enforced by commitlint (husky `commit-msg` hook): types feat, fix, hotfix, refactor, test, chore, docs, style, perf, ci, build, release, revert; **subject all lower case**; header ≤ 100 chars. End messages with the Co-Authored-By line.
- Branches follow [Conventional Branch](https://conventionalbranch.org), also for trials: `feat/12-status-count`, `fix/…`, `hotfix/…`, and `chore/…` for everything else (docs, refactors, tests, CI): it has no other types.
- Avoid `!` / `BREAKING CHANGE` unless really intended: it bumps the major version.
- Every push to `main` runs the checks of `.github/workflows/release.yml`; a release is made only by hand (#143): Actions → Release → «Run workflow» on `main` (or `gh workflow run release.yml --ref main`, only when the owner asks). semantic-release then tags `vX.Y.Z` and creates a draft GitHub release from every commit since the last one (feat → minor, fix → patch); the same run publishes the Docker image, attaches the desktop installers and then publishes the release (`desktop.yml`). `package.json` versions are not bumped; the app reads the latest git tag (`git fetch --tags` after a release, then restart).
- Every issue and pull request has an assignee from the moment it is created or taken (`--assignee m-bonanno` for work done by Claude, agents included; `gh pr edit` fails on this repo, use `gh api -X POST repos/m-bonanno/job-radar/issues/<n>/assignees -f 'assignees[]=m-bonanno'`), and a pull request carries its issue's labels.
- **Don't push to `main` yourself** (it is protected: only pull requests whose checks pass and that the owner approved, #146), and don't start a release unless the owner asks. The owner's own pull requests (yours included) can't be approved by their author: once the owner says to merge, wait for the checks, then `gh pr merge <n> --squash --admin`.
- Keep `conventional-changelog-conventionalcommits` on `^9` (v10 breaks semantic-release 25's notes).
