# job-radar

Personal job-alert tool. It collects new job postings from several sources, scores
each one against a candidate profile (CV + requirements) with a local LLM, shows the
results live in a local web UI, and can push the best matches to a Telegram channel.

Private project, runs only on the local machine.

## Architecture

```
sources (Jooble API, LinkedIn public search)
        │  polled on a schedule, deduplicated
        ▼
   SQLite database ──► rule filters (location, keywords, contract)
        │                     │
        │                     ▼
        │            local LLM scoring (llama.cpp llama-server, Vulkan on the GPU)
        │                     │  score 0-100 + reasons, against the CV in private/
        ▼                     ▼
   local web UI (React + Vite)       Telegram Bot API (sendMessage)
   live list, filters, profile       alerts above a score threshold,
   and requirements editor           toggled per profile from the UI
```

## Stack

- Node 24, TypeScript, npm workspaces
- Server: Fastify, SQLite (`node:sqlite`), scheduled polling
- Web UI: React + Vite, live updates over Server-Sent Events
- Telegram: Bot API over plain `fetch` (send-only)
- Scoring: llama.cpp `llama-server` from Ubuntu's apt (`llama.cpp`, `libggml0-backend-vulkan`)

## Sources

| Source | Method | Notes |
|---|---|---|
| Jooble | Official API | Free key, aggregates many boards |
| Indeed | Not used | No public API, and its pages sit behind a bot check that we don't bypass. Jooble covers many of the same postings |
| LinkedIn | Public job search pages | Logged-out search only, one OR-combined query per track, hourly; manual searches at most every 20 min; full descriptions at most 10 an hour; pauses 30 min (doubling up to 4 h) on 429/999/403 or a login wall |

LinkedIn is read slowly and only through its public, logged-out listings, for personal use.

## Privacy

`private/` (CVs, profiles) and `data/` (database) are git-ignored and never leave
this machine. Secrets live in `.env` (see `.env.example`).

## Releases

Commits follow [Conventional Commits](https://www.conventionalcommits.org/), checked by commitlint
in a husky `commit-msg` hook (`npm install` enables it). Allowed types: feat, fix, hotfix, refactor,
test, chore, docs, style, perf, ci, build, release, revert; subject in lower case, header ≤ 100 chars.

Every push to `main` runs `.github/workflows/release.yml`: typecheck and build, then
semantic-release creates the next `vX.Y.Z` tag and the GitHub release when the new commits
contain a `feat` (minor), `fix`/`hotfix` (patch) or a breaking change (major). The app shows the
latest tag as its version; `package.json` versions are not bumped.

## Setup

1. `npm install`
2. `cp .env.example .env` and fill in the keys (Jooble is free; Telegram token from @BotFather).
3. Put the candidate's CV in `private/cv/` and a profile in `private/profiles/<id>.json`
   (see `examples/profile.example.json`).
4. Start the local LLM (Ubuntu: `sudo apt install llama.cpp libggml0-backend-vulkan`):
   ```bash
   llama-server -m <model>.gguf --host 127.0.0.1 --port 8080 -ngl 99 -c 8192 --jinja
   ```
5. `npm run build` (web UI), then `npm start` and open http://127.0.0.1:4317

Development: `npm run dev:server` and `npm run dev:web` (Vite on :5173, proxies `/api`).

## Docker

An alternative to steps 1, 4 and 5 above: `Dockerfile` builds the app (server and web UI) and
`docker-compose.yml` runs it, optionally with a llama.cpp server on an NVIDIA GPU. Linux with
Docker Engine 25+; the `llm` service also needs the NVIDIA Container Toolkit.

1. `.env`, `private/cv/` and `private/profiles/` as in steps 2-3. They are mounted into the
   container, never copied into the image; so is `data/` (database, bus timetables).
2. Models live in `models/` (or `LLM_MODELS_DIR`). Download one from the app (Stato → Modello AI)
   or drop any GGUF file there: the `llm` service runs llama.cpp in router mode
   (`deploy/llm-router.sh`), serving every file by its name and restarting itself when the app
   adds or removes one.
3. Start:
   ```bash
   APP_VERSION=$(git describe --tags --abbrev=0) docker compose --profile llm up -d --build
   ```
   Without `--profile llm` only the app starts: point `LLM_BASE_URL` in `.env` at any
   OpenAI-compatible server (llama-server, Ollama, LM Studio). `APP_VERSION` is only the version
   shown in the footer.
4. Open http://127.0.0.1:4317. Logs: `docker compose logs -f app`.

Both services use host networking, so the app sees this PC's browser as `127.0.0.1` (no password
from here) and other devices still need `UI_PASSWORD` when `HOST=0.0.0.0`. The container runs as
uid/gid 1000 by default (`UID`/`GID` to change it), which must be able to write `data/`.
Bus timetables: `docker compose run --rm app npm run transit:import`.

Don't run it next to the systemd services: they use the same ports (4317, 8080).

## Bus itineraries ("Come arrivare")

Each job's details show how to get there from home by Perugia's urban buses and back, computed
locally (the home position never leaves this machine):

1. Put the timetable PDFs in `data/transit/` (`01_Urbano_PG_Inv.pdf`, `20261109-gimo-orari.pdf`)
   and run `npm run transit:import`. It reads the tables from the PDFs' word positions
   (`pdftotext -bbox`), writes `timetable.json`, then places every stop: OpenStreetMap bus stops by
   name (one Overpass download, cached), the local LLM for doubtful names, Nominatim, or between the
   neighbouring stops; each choice is checked against the bus times. It prints a summary and every
   doubt. `data/transit/stop-overrides.json` (`{ "STOP NAME": [lat, lon] }`) fixes a stop by hand.
2. The server routes with a Connection Scan over the trips of the chosen day (up to 2 changes,
   walking up to 1.2 km to and from stops and 400 m between them).
3. The workplace is the address typed on the job, else the company on OpenStreetMap, else an
   address written in the posting (only when found word for word), else the town centre.

## How alerts work

Every new posting goes through the rule filters (area, excluded keywords), then the LLM
scores it 0-100 against the CV and notes. When Telegram alerts are switched on for a
profile, postings found from that moment on with a score at or above the threshold are
sent to the channel. Older postings are never sent, so turning alerts on doesn't flood it.
