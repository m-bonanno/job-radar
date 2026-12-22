# Job Radar documentation

The pages behind the short [README](../README.md). They live in the repository, so they change with the code and are
reviewed in the same pull requests. Parts of [API](api.md) and [Data model](data-model.md) are generated from the code
(`npm run docs`), and `npm test` fails when they fall behind.

## Using Job Radar

| Page | For | What |
|---|---|---|
| [Install and run](install.md) | Whoever installs it | Docker, GPU, Windows and Mac, without Docker, from a phone (Tailscale, Wi-Fi), the `.env` file, updates, backups and moving |
| [User guide](user-guide.md) | The person looking for work | The lists of postings, Profilo, Impostazioni and Stato, Telegram, filters and sorting, «Come arrivare», in the UI's own words |
| [Privacy](privacy.md) | Everyone | Every request that leaves the computer, what is kept and for how long, deleting a profile, intended use |

## How it works

| Page | What |
|---|---|
| [Architecture](architecture.md) | The pipeline (poll → filters → scoring → judge → alerts), the background loops, the module map of `apps/server`, `apps/web` and `shared/` |
| [Data model](data-model.md) | Where data lives, the entities, every table and column, the `settings` keys, retention, migrations |
| [API](api.md) | Every route of the server and the live events |
| [Sources](sources.md) | Each job source, its limits and etiquette, how to add one |
| [Scoring](scoring.md) | The local AI, the prompt, the fixed rules (`judge.ts`, `rater.ts`), the eval |
| [Transit](transit.md) | Bus timetables (GTFS, PDF), routing, where the work is |

## Working on it

| Page | What |
|---|---|
| [Contributing](contributing.md) | Issue → branch → pull request, commits, running and testing, which page a change updates |
| [CONTRIBUTING.md](../CONTRIBUTING.md) | Issue templates, labels, the checks CI runs |
| [CLAUDE.md](../CLAUDE.md), [AGENTS.md](../AGENTS.md) | Conventions for coding agents |
| [SECURITY.md](../SECURITY.md) | Reporting a vulnerability; the security design |
| [`apps/server/src/sources/README.md`](../apps/server/src/sources/README.md) | Adding a job source, step by step |
