# job-radar

Personal job-alert tool. It collects new job postings from several sources, scores
each one against a candidate profile (CV + requirements) with a local LLM, shows the
results live in a local web UI, and can push the best matches to a Telegram channel.

Private project, runs only on the local machine.

## Architecture

```
sources (Adzuna API, Jooble API, LinkedIn public search)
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
| Adzuna | Official API | Free key, covers Italy |
| Jooble | Official API | Free key, aggregates many boards |
| Indeed | Not used | No public API, and its pages sit behind a bot check that we don't bypass. Adzuna and Jooble cover many of the same postings |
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
2. `cp .env.example .env` and fill in the keys (Adzuna and Jooble are free; Telegram token from @BotFather).
3. Put the candidate's CV in `private/cv/` and a profile in `private/profiles/<id>.json`
   (see `examples/profile.example.json`).
4. Start the local LLM (Ubuntu: `sudo apt install llama.cpp libggml0-backend-vulkan`):
   ```bash
   llama-server -m <model>.gguf --host 127.0.0.1 --port 8080 -ngl 99 -c 8192 --jinja
   ```
5. `npm run build` (web UI), then `npm start` and open http://127.0.0.1:4317

Development: `npm run dev:server` and `npm run dev:web` (Vite on :5173, proxies `/api`).

## How alerts work

Every new posting goes through the rule filters (area, excluded keywords), then the LLM
scores it 0-100 against the CV and notes. When Telegram alerts are switched on for a
profile, postings found from that moment on with a score at or above the threshold are
sent to the channel. Older postings are never sent, so turning alerts on doesn't flood it.
