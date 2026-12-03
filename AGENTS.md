# AGENTS.md

Instructions for coding agents (Codex, Kimi, Gemini, Cursor and others) working on Job Radar.

- **Read [CLAUDE.md](CLAUDE.md) first.** It holds the project's rules for every agent, not only Claude: language
  (English code and docs, Italian UI), private data, running and testing, sources etiquette, commits and releases.
  This file doesn't repeat them.
- **Then the page of [`docs/`](docs/README.md) for the area you touch**: [Architecture](docs/architecture.md) (the
  pipeline and the module map), [Data model](docs/data-model.md), [API](docs/api.md), [Sources](docs/sources.md),
  [Scoring](docs/scoring.md), [Transit](docs/transit.md), [Privacy](docs/privacy.md).
- **Before committing:** `npm run typecheck` and `npm test`. After changing a route, a live event or a migration:
  `npm run docs`. A change updates its docs page ([Contributing](docs/contributing.md#keeping-the-docs-current)).
- **Never** commit `private/`, `data/` or `.env`, put a real person's data anywhere in the repository, or push to
  `main`.
