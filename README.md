# job-radar

Personal job-alert tool. It collects new job postings from several sources, scores
each one against a candidate profile (CV + requirements) with a local LLM, shows the
results live in a local web UI, and can push the best matches to a Telegram channel.

Private project, runs only on the local machine.

## Architecture

```
sources (Adzuna API, Jooble API, Indeed, LinkedIn)
        │  polled on a schedule, deduplicated
        ▼
   SQLite database ──► rule filters (location, keywords, contract)
        │                     │
        │                     ▼
        │            local LLM scoring (llama.cpp llama-server, Vulkan on the GPU)
        │                     │  score 0-100 + reasons, against the CV in private/
        ▼                     ▼
   local web UI (React + Vite)       Telegram bot (grammY)
   live list, filters, profile       alerts above a score threshold,
   and requirements editor           toggled per profile from the UI
```

## Stack

- Node 24, TypeScript, npm workspaces
- Server: Fastify, SQLite (`node:sqlite`), scheduled polling
- Web UI: React + Vite, live updates over Server-Sent Events
- Telegram: grammY
- Scoring: llama.cpp `llama-server` from Ubuntu's apt (`llama.cpp`, `libggml0-backend-vulkan`)

## Sources

| Source | Method | Notes |
|---|---|---|
| Adzuna | Official API | Free key, covers Italy |
| Jooble | Official API | Free key, aggregates many boards |
| Indeed | Page scraping | No public API; low frequency, may break or get blocked |
| LinkedIn | Page scraping | Public job search only; low frequency, may break or get blocked |

Scrapers poll slowly and only read public listings, for personal use.

## Privacy

`private/` (CVs, profiles) and `data/` (database) are git-ignored and never leave
this machine. Secrets live in `.env` (see `.env.example`).

## Status

Scaffolding. Next: candidate profile from the CV, then the first sources.
