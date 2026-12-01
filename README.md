# job-radar

Self-hosted job alerts for Italian job seekers. Job Radar collects new postings from job
boards, filters them by your area and words to avoid, and has a **local** AI read each one
against your CV and preferences: a score from 0 to 100, the reasons in plain Italian, how genuine
the posting looks, the pay (as written, or estimated from the national contract) and the
distance from home. You browse them in a web page on your own computer and can get the best
ones on a private Telegram channel.

The CV and the home address never leave your computer: the CV is read only by the AI running on
it, and the home address is used only to compute distances locally. If you turn on Telegram
alerts, the messages you receive go through Telegram (see [Privacy](#privacy)). The interface is
in Italian.

![Job Radar: postings with score, reasons, pay and contract](docs/screenshots/jobs.png)
<sub>Demo with real public postings, scored for a made-up candidate.</sub>

## In italiano

Job Radar cerca per te i nuovi annunci di lavoro, scarta quelli fuori zona o con parole che non
vuoi (provvigioni, porta a porta…) e li fa leggere a un'intelligenza artificiale che gira **sul
tuo computer**: per ogni annuncio ti dice quanto è adatto al tuo CV e perché, se sembra un annuncio
serio, lo stipendio (scritto o stimato dal contratto nazionale) e quanto è lontano da casa. I
migliori possono arrivarti su Telegram. Il CV e l'indirizzo di casa non escono mai dal tuo computer
(i messaggi Telegram, se li attivi, passano dai server di Telegram: c'è l'opzione «Messaggi
essenziali» per mandare solo titolo, azienda, luogo e link).

Per installarlo serve un computer con Linux e Docker (vedi sotto, "Quick start"); poi tutto si
fa dalla pagina web: crei il profilo, scarichi il modello AI, carichi il CV, inserisci la chiave
gratuita di Jooble. Problemi o idee? Apri una [issue](../../issues), anche in italiano.

## What it does

- **Sources**: [freehire](https://freehire.me) (company career pages, no key needed) and
  [Jooble](https://jooble.org/api/about) (official API, free key). LinkedIn's public pages can be
  turned on, off by default (see [Sources](#sources)). Subito, Bakeca and Indeed block automated
  access, so they aren't read.
- **Filters**: accepted and excluded zones (districts and nearby towns suggested from
  OpenStreetMap), words to avoid, duplicates across sources.
- **AI scoring** with a local model (llama.cpp): fit 0-100, reasons, red flags, roles, how
  genuine the posting looks; pay, contract, hours, CCNL, experience and perks read from the text.
- **Pay**: shown as written, or estimated from the CCNL Commercio minimums (marked "stima").
- **Who the employer is**: its own website (from the posting's email or links), its Wikipedia
  page and, with an optional [Brave Search](https://brave.com/search/api/) key, a web search,
  summed up by the local AI in a sentence and used to judge how genuine the posting looks.
- **Web UI**: live list with the jobs new since your last visit on top, filters, saved jobs,
  profile and CV upload, AI model download, several profiles; cover letters written from the CV;
  jobs added by hand (pasted text or link).
- **Applications**: the day you applied, where it stands, notes, and a reminder to follow up
  when there's no answer.
- **Telegram alerts** above a score threshold (one message per job with buttons, or a daily
  summary), only for postings found after alerts are on; follow-up reminders.
- **Bus routes** ("Come arrivare"): door to door by urban bus, from local timetables. Currently
  only Perugia's (see [Bus routes](#bus-routes-come-arrivare)); hidden when no timetable is imported.

## Quick start (Docker)

Linux with Docker Engine 25+. The AI runs best on a graphics card with 8 GB for the recommended
model; pick the variant for yours:

| Graphics card | Compose profile | Notes |
|---|---|---|
| NVIDIA | `llm` | needs the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/) |
| AMD or Intel | `llm-vulkan` | uses `/dev/dri` |
| none | `llm-cpu` | works, but slowly: choose the "Leggero" model |

```bash
git clone https://github.com/m-bonanno/job-radar.git
cd job-radar
touch .env                # optional: keys can be set from the app
APP_VERSION=$(git describe --tags --abbrev=0) docker compose --profile llm up -d --build   # or llm-vulkan / llm-cpu
```

Open http://127.0.0.1:4317 and:

1. create your profile (name, town, jobs to look for);
2. follow the **Per iniziare** list: download an AI model and add your free Jooble key
   (**Impostazioni**), upload your CV (**Profilo**). Telegram and the home address are optional.

The first search starts as soon as a source is on. Already running an OpenAI-compatible server
(llama.cpp, Ollama, LM Studio)? Leave out the `llm` profile and set `LLM_BASE_URL` (and
`LLM_MODEL`) in `.env`. Released images are also on `ghcr.io/m-bonanno/job-radar`.

### Docker details

- `data/` (database, timetables), `private/` (profiles, CVs) and `.env` are mounted, never
  copied into the image. Models live in `models/` (or `LLM_MODELS_DIR`).
- The `llm` service runs llama.cpp in router mode (`deploy/llm-router.sh`): every GGUF file in
  `models/` is usable by its name, and the server restarts itself when the app adds or removes one.
- Both services use host networking, so the app sees your browser as `127.0.0.1` (no password
  from this computer). With `HOST=0.0.0.0` other devices on your network can open it too, with
  `UI_PASSWORD`.
- The container runs as uid/gid 1000 (`UID`/`GID` to change it), which must be able to write `data/`.
- Update: `git pull`, then the same `docker compose ... up -d --build`. Logs: `docker compose logs -f app`.

## Sources

| Source | Method | Notes |
|---|---|---|
| Jooble | Official API | Free key (Italian keys work on `it.jooble.org`), aggregates many boards |
| freehire | Public API, no key | On by default. Company career pages (Teamtailor, Workday, inRecruiting…); its terms allow keyless use for a tool you run for yourself. Postings it takes from LinkedIn are skipped |
| LinkedIn | Public job search pages | **Off by default.** LinkedIn's terms don't allow automated access; `LINKEDIN_ENABLED=true` turns it on, at your own risk. Logged-out pages only, one query per track hourly, at most 10 full descriptions an hour, backs off 30 min to 4 h when asked to slow down |
| Indeed | Not used | No public API, and a bot check we never bypass |

## Privacy

- `private/` (profiles, CVs, home address) and `data/` (database) are git-ignored and stay on
  your computer. Keys live in `.env` (see `.env.example`).
- The CV goes only to the local AI. The home position is never sent anywhere: distances and bus
  routes are computed locally.
- OpenStreetMap (Nominatim, Overpass) receives only company names, workplace addresses, town
  names and bus stop names. Hugging Face receives only model downloads.
- Job sources (Jooble, freehire, LinkedIn if enabled) receive the searches: job titles and towns.
- Wikipedia and, with a key, Brave Search receive company names (and the job's town); the
  company's own website, when the posting names it, is read once a month at most.
  A job added by link is read from that link once, like opening it in a browser.
- **Telegram** (optional): the alerts go through Telegram's servers. A full message holds the
  posting, its score and the AI's reasons, which can mention the candidate's first name and past
  jobs. With **Messaggi essenziali** (Profilo → Telegram) only the title, company, place, score and
  link are sent. The buttons under each message (Salva, Non mi interessa) only send back which one
  was pressed.

## Architecture

```
sources (Jooble API, freehire API, LinkedIn public pages if enabled, jobs added by hand)
        │  polled hourly, deduplicated
        ▼
   SQLite database ──► rule filters (zones, words to avoid)
        │                     │
        │                     ▼
        │            local LLM (llama.cpp): score, reasons, roles, trust;
        │            pay, contract, CCNL, perks read from the posting
        ▼                     ▼
   web UI (React + Vite)            Telegram Bot API (optional)
   live list, profile, CV, models   alerts or a daily summary, buttons,
   applications and follow-ups      follow-up reminders
```

- Node 24 runs the TypeScript server directly (type stripping, no build); Fastify, `node:sqlite`.
- Web UI: React + Vite, live updates over Server-Sent Events.
- `shared/` holds the types and rules both apps use (labels, thresholds, pay estimates).

## Bus routes ("Come arrivare")

Each job's details can show how to get there from home by urban bus and back. The importer reads
Perugia's Busitalia timetable PDFs; other cities need their own importer (a GTFS one would be
the general solution, contributions welcome).

1. Put the timetable PDFs in `data/transit/` (`01_Urbano_PG_Inv.pdf`, `20261109-gimo-orari.pdf`)
   and run `npm run transit:import` (Docker: `docker compose run --rm app npm run transit:import`).
   It reads the tables from the PDFs' word positions (`pdftotext -bbox`), then places every stop
   (OpenStreetMap stops by name, the local LLM for doubtful names, Nominatim, or between the
   neighbouring stops), checking each choice against the bus times.
   `data/transit/stop-overrides.json` (`{ "STOP NAME": [lat, lon] }`) fixes a stop by hand.
2. The server routes with a Connection Scan over the trips of the chosen day (up to 2 changes,
   walking up to 1.2 km to and from stops and 400 m between them).
3. The workplace is the address typed on the job, else the company on OpenStreetMap, else an
   address written in the posting (only when found word for word), else the town centre.

## Without Docker

1. Node 24 and `poppler-utils` (`pdftotext`); `npm install`.
2. `cp .env.example .env` and fill in the keys.
3. A local LLM server, e.g. llama.cpp:
   `llama-server -m <model>.gguf --host 127.0.0.1 --port 8080 -ngl 99 -c 8192 --jinja`.
4. `npm run build` (web UI), then `npm start` and open http://127.0.0.1:4317.

`deploy/` has systemd user units for this setup. Development: `npm run dev:server` and
`npm run dev:web` (Vite on :5173, proxies `/api`).

## Development

- `npm run typecheck` (both workspaces) and `npm test` (Node's test runner) before committing.
- Commits follow [Conventional Commits](https://www.conventionalcommits.org/), checked by
  commitlint (`npm install` enables the hook); subject in lower case, header ≤ 100 chars.
- CI (`.github/workflows/ci.yml`) runs typecheck, tests, the web build and a Docker build on
  pull requests. Every push to `main` runs the same gates, then semantic-release creates the next
  `vX.Y.Z` tag and GitHub release (`feat` → minor, `fix` → patch) and publishes the Docker image.
  The app shows the latest tag as its version.

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md); vulnerabilities go through [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
