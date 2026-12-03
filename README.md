# Job Radar

**The right job postings, not all of them.** Job Radar reads the new job postings of your area every day and
compares them with your CV using an AI that runs **on your own computer**. It tells you how well each posting fits
and why, whether it looks genuine or a waste of time, who is really hiring, the pay (as written, or estimated from
the national collective agreement) and how far it is from home. The best ones reach you on Telegram, with the
buttons «Salva», «Non mi interessa» and «Ho inviato la candidatura».

Free and open source (MIT). No telemetry: the CV never leaves the computer, and nothing reaches the people who wrote
the program. The interface is in Italian: it is made for job seekers in Italy.

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/jobs-dark.png">
    <img src="docs/screenshots/jobs.png" alt="The list of postings: fit in words, pay, the AI's reasons" width="72%">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/mobile-dark.png">
    <img src="docs/screenshots/mobile.png" alt="The same list on a phone" width="24%">
  </picture>
</p>
<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/details-dark.png">
    <img src="docs/screenshots/details.png" alt="A posting's details: pay, the posting's text, who the employer is, the application" width="55%">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/telegram-dark.png">
    <img src="docs/screenshots/telegram.png" alt="Alerts on Telegram, with their buttons" width="41%">
  </picture>
</p>
<sub>Demo with invented data (<code>npm run demo</code>): the person and the postings don't exist, and the Telegram
channel is a mock (nothing was sent).</sub>

## Who it's for

- **People looking for a job in Italy**, especially in a local market (offices, shops, services), who want fewer
  anonymous, fake or far-away postings. They use Telegram and, when needed, the web page.
- **Whoever installs it**: usually a relative or a friend who is handy with computers. Installing takes about half
  an hour and a terminal; after that, everything is done from the web page.

## What it does

- **Sources**: [freehire](https://freehire.me) (companies' own careers pages, no key needed),
  [Jooble](https://jooble.org/api/about) (official API, free key) and, if you want,
  [Adzuna](https://developer.adzuna.com) (official API, free keys). LinkedIn can be switched on but is off by
  default (see [Sources](#sources)). Subito, Bakeca and Indeed block automated programs: they are never read.
- **Filters**: accepted and excluded areas (nearby districts and towns suggested from OpenStreetMap), words to
  avoid, remote jobs abroad, duplicates across sources (the same title, company and town however each site writes
  the province or the legal form, «Rossi S.r.l.» or «Rossi Italia»; also the same text, title and town under another
  name: a job board's copy of a company's posting is listed and sent once).
- **Evaluation by the local AI** (llama.cpp): fit 0-100 in words, reasons, problems, roles, how genuine the posting
  looks; pay, contract, hours, collective agreement (CCNL), experience and perks read from the text. A posting that
  doesn't name the employer, from someone who isn't an authorised employment agency or a public body, is marked
  «Azienda non indicata»: it is listed and sent with a reminder to ask for the name before sending the CV. Authorised
  agencies are the ones in a dated copy of the ministry's [Albo informatico delle Agenzie per il
  lavoro](https://www.lavoro.gov.it/strumenti-e-servizi/pagine/albo-nazionale-delle-agenzie-il-lavoro) kept in
  `shared/agencies.ts` (`npm run albo:update` refreshes it), plus those quoting their authorisation in the posting.
  «Sospetto» (hidden, never sent) is kept for real warning signs: a fee to pay, commission-only pay, text aimed at the
  AI, or a publisher with 20 or more postings in three weeks that never say for whom (its excerpts too, once its
  whole postings show it: a job site's cut text alone may have left out the name).
- **Pay**: as written, or estimated from the CCNL minimums (marked «stima»), also as net monthly pay.
- **Who the employer is**: its website (from the posting's email or links) and its Wikipedia page; for the postings
  that fit (score from 50, not «Sospetto») also, with an optional [Brave Search](https://brave.com/search/api/) key,
  a web search, and all of it summed up in one sentence, so the searches go to employers worth applying to.
  Companies found before the key was set can be searched again from Impostazioni (at most 900 searches a month,
  spread over the weeks); in a card's details, the «Azienda» box says when the company was searched that way, with
  Brave's logo and «Powered by Brave», the attribution Brave's API terms describe (the logo is a trademark of Brave
  Software). The website and Wikipedia are read again every 30 days, and the summary follows them; Brave is
  asked again only after 3 months (changeable in Impostazioni). One search per employer: the same company hiring
  in another town (the same website or Wikipedia page, never just the same name) takes over that search and its
  summary, two lookups at the same moment share one search, and when the AI can't sum the results up they wait
  in memory (a day at most) for its next attempt instead of being searched again.
- **Web page**: a live list with the new postings since your last visit on top, filters, one-tap filters for
  the postings that give the workplace address, name the employer or write the pay, saved postings,
  applications with reminders to follow up, cover letters written from the CV (formal or friendly, short or
  detailed), postings added by hand (text or link). The person looking for work has two tabs, Annunci and
  Profilo; Impostazioni and Stato, for whoever installed Job Radar, sit behind the «Gestione» gear, which shows a
  red dot when something stops working. A strip under the header says what is running in the background;
  «Stato» shows everything (each source with how many fitting postings it brought in the last 7 days, next
  searches, today and the last 7 days, the AI, free limits). Light or dark theme in Impostazioni → Aspetto.
- **Telegram**: one message per posting with buttons, or one summary a day; reminders for applications without an
  answer; a summary every Monday. Something arrives every day (with a message per posting, a line at 20:00 when
  nothing was sent), and after the computer was off for more than 6 hours a message says from when to when: a whole
  day of silence means the radar is stopped. Technical problems (a source or the AI not working, backups, disk
  space) go to a chat of their own, «Avvisi tecnici a» in Impostazioni → Telegram, usually the private chat with the
  bot of whoever installed it; without one they show only on Stato. The channel with the postings hears only when
  alerts stop: «Il radar è fermo da 26 ore: chi l'ha installato è stato avvisato.»
- **Buses** («Come arrivare»): the trip from home to work by bus, from your city's timetables in GTFS format (what
  most transport companies publish) or from Perugia's PDF timetables (see [Bus routes](#bus-routes-come-arrivare));
  hidden when there are no timetables. A posting that names only the town gets «circa» the distance and the bus to
  its centre: for another town, and for your own when home is 3 km or more from its centre (an outlying village).
  When walking all the way (up to 2 km) beats the buses, it is the recommended way and the card says «🚶 13 min a
  piedi»: near home, a bus trip may otherwise go through the centre and back. A posting that names a district or a
  nearby village (one of the areas suggested in the filters) is placed there; for a chain with several shops in
  town, at its shop nearest to that place on OpenStreetMap (within 2.5 km), else at the place's centre.

## Try it in two minutes

The demo runs the real web page on invented data: no keys, no AI, no Docker. It needs git and
[Node.js 24](https://nodejs.org).

```bash
git clone https://github.com/m-bonanno/job-radar.git
cd job-radar
npm install
npm run build
npm run demo
```

Then open http://127.0.0.1:4320.

## What you need

- A computer with **Linux, git and Docker** that stays **on** (the radar works while the computer is on).
- For the AI, a **graphics card with 8 GB** (NVIDIA, or AMD/Intel with Vulkan). With NVIDIA, Docker also needs the
  [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html):
  without it the AI runs on the processor (`./scripts/start.sh` says so). Without a graphics card it still works,
  much more slowly, with the «Leggero» model.
- About **15 GB of disk**: 7 GB for the programs, 7 GB for the AI model.
- Optional: a free **Jooble key** ([it.jooble.org/api/about](https://it.jooble.org/api/about)) for more postings
  (freehire works without a key), and Telegram.

**What it costs:** nothing but the electricity of a computer left on. When it has nothing to do, the AI frees the
graphics card.

## Install

```bash
git clone https://github.com/m-bonanno/job-radar.git
cd job-radar
./scripts/start.sh
```

The script checks Docker, prepares the folders and the `.env` file (with a random key for the local AI), picks the
AI build that suits the graphics card and starts everything. Then open http://127.0.0.1:4317 and follow the
**Per iniziare** list: create the profile, download the AI model, enter the Jooble key, upload the CV. For Telegram,
create a bot with @BotFather and add it as an administrator of your channel: Job Radar finds the channel by itself
(Impostazioni → Telegram). If you install it for someone else, press «Avvia» in your own private chat with the bot
and choose it in «Avvisi tecnici a»: the technical warnings come to you, not to their channel.

**Updating:** `./scripts/update.sh`. It moves to the latest release (never code that hasn't passed the release
checks), starts it and waits until it answers; if the new version doesn't start, the previous one is started
again. Before a new version first starts, Job Radar makes a copy of its database. Then the old versions' images
are removed, as they take gigabytes.

### Windows and Mac (guides not tried yet)

Job Radar is developed and used on Linux. On Windows and Mac it should work as below, but **these paths haven't
been tried yet**: if you try one, tell us how it went with an
[installation report](../../issues/new?template=install.yml), working or not.

**Windows 10/11 (WSL2)**
1. In PowerShell as administrator: `wsl --install`, then restart (it installs Ubuntu).
2. Install [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/) (4.34 or newer) with the
   WSL2 engine; in Settings → Resources → WSL integration turn Ubuntu on, in Settings → Resources → Network turn on
   «Enable host networking».
3. With an NVIDIA card the up-to-date NVIDIA driver for Windows is enough: Docker Desktop passes it to containers.
4. In the Ubuntu terminal, in your Linux home (not under `/mnt/c`): `git clone …`, `cd job-radar`,
   `./scripts/start.sh`. Then open http://127.0.0.1:4317 in the Windows browser; if it asks for a password, set
   `UI_PASSWORD` in the `.env` file.

**Mac (Apple Silicon)**
Docker on a Mac can't use the graphics card: run the AI outside Docker with [Ollama](https://ollama.com), which uses
the Mac's GPU.
1. Install Ollama and download a 9B Qwen3.5 model (the exact name is on ollama.com, e.g. `qwen3.5:9b`).
2. Install Docker Desktop (4.34+) and turn on «Enable host networking».
3. In the `.env` file: `LLM_BASE_URL=http://host.docker.internal:11434/v1` and `LLM_MODEL=` with the model's name.
4. `PROFILE=none ./scripts/start.sh` (only the app, without the AI container).

## From a phone

The simplest way is **Telegram**: the postings arrive there, with buttons. To open the web page from a phone too,
the recommended way is [Tailscale](https://tailscale.com), free for personal use: the phone reaches Job Radar over
HTTPS, away from home too, only your devices can reach it, and it can be installed as an app (guide not tried yet):

1. Install Tailscale on the computer and on the phone, with the same account.
2. On the computer: `sudo tailscale serve --bg 4317`. The first time it asks you to turn on HTTPS for your
   Tailscale network (follow the link); then it prints an address like `https://computer-name.your-tailnet.ts.net`.
3. In the `.env` file: `ALLOWED_HOSTS=computer-name.your-tailnet.ts.net`, a password in `UI_PASSWORD`, and remove
   `HOST=0.0.0.0` (or write `HOST=127.0.0.1`): with Tailscale serve the phone goes through HTTPS, so Job Radar
   doesn't need to listen on the network. Then `./scripts/start.sh`.
4. On the phone open that address, enter the password and choose «Install app» from Chrome's menu.

Everyone coming through Tailscale still needs the password. HTTPS certificates are public: the computer's
Tailscale name appears in public certificate logs, so give the computer a name that says nothing about you.

**On the same Wi-Fi, without Tailscale**: put `HOST=0.0.0.0` and a password in `UI_PASSWORD` in the `.env` file,
then run `./scripts/start.sh`. The address to open is shown in Impostazioni → Dal telefono (VPN tunnels and Docker
bridges are left out). It is plain HTTP: whoever is on the same Wi-Fi can read the password and the postings, and
Impostazioni says so. `HOST=0.0.0.0` also listens on the computer's other networks, VPNs included (they still need
the password). From the browser's menu you can add it to the home screen; it opens in the browser, since installing
it as an app needs HTTPS. Never open ports on the router.

## Backups and moving

Job Radar copies its database every day into `data/backups/` (the last 7 copies) and before a new version first
starts (the last 3, named after both versions: `job-radar-v0.26.1-before-v0.27.0.db` is the database as 0.26.1 left
it). The Stato page says when the last copy was made; when there has been none for two days, or the disk is almost
full, Job Radar says so there and in the «Avvisi tecnici a» chat. The copies are on the same disk: copy
`data/backups/` to a USB stick from time to time.

To move Job Radar to another computer, or to keep a copy elsewhere, copy `data/`, `private/` and `.env`; the AI
model is downloaded again. To go back to a copy: stop the app (`docker compose stop app`), replace
`data/job-radar.db` with the one in `data/backups/`, delete `data/job-radar.db-wal` and `data/job-radar.db-shm` if
they exist, then `docker compose start app`. To go back to the version before an update as well, restore its copy
and run `git checkout v0.26.1` (that version) and `./scripts/start.sh` instead.

The profiles and their CVs are copied every day too, into `data/backups/profiles-YYYY-MM-DD/` (the last 7 days),
laid out as in `private/`: to restore a profile, copy its `profiles/<id>.json` and its CVs back into `private/`.

**Deleting a profile** (Profilo → Avanzate → Elimina il profilo) removes its scores, the AI's reasons, applications,
notes and letters at once: from the database, from every database copy in `data/backups/` (each one is cleaned, the
other profiles stay) and, with its file and CVs, from the profile copies. Its file and the CVs uploaded for it wait
30 days in `private/.deleted/` in case it was deleted by mistake (to put it back, move them into `private/`: its
matches don't come back), then they are deleted. To delete them at once, delete that folder. Copies you made
elsewhere, such as on a USB stick, are yours to delete.

## Privacy: what leaves your computer

- **The CV** goes only to the local AI. `private/` (profiles, CVs, home address) and `data/` (database) stay on the
  computer and never go into git.
- **The home address** is looked up **once** on OpenStreetMap (Nominatim) when you enter it, to find its position;
  after that only the coordinates stay on the computer, and distances and routes are computed here. A route's «Apri
  in Google Maps» button opens Google Maps in the browser with home and destination: only if you press it.
- **OpenStreetMap** (Nominatim; Overpass on overpass-api.de, with overpass.kumi.systems as a fallback) receives
  company names, workplace addresses, names of towns, districts and bus stops (a chain's shop is searched by its
  name within a small box around the district a posting names). Background lookups are at most one every 15
  seconds, as its [policy](https://operations.osmfoundation.org/policies/nominatim/) asks, and the ones you wait for
  (the home address, «Come arrivare», an address typed on a job) at most one a second; `NOMINATIM_ENABLED=false`
  turns them off.
- **The sources** (Jooble, freehire, Adzuna, and LinkedIn when on) receive the searches: jobs and towns.
- **Posting pages**: for postings scoring 50 or more, the original page is read once, saying who we are, to find
  the workplace's address. Never Jooble's or LinkedIn's pages, nor freehire's and Adzuna's links (they count clicks
  for the employers: a program would count fake ones).
- **Wikipedia** and, with the key, **Brave Search** receive company names (Brave also the posting's town, unless
  the job is remote); Brave's results are never stored, only the summary (when the AI can't sum them up, they
  wait in memory for a day at most). The company's website, when the posting names
  it, is read once. A posting added with a link is read from that link.
- **The web page on a phone** (optional): with `HOST=0.0.0.0` it travels over the Wi-Fi as plain HTTP, password
  and postings included; through Tailscale serve it is encrypted and reaches only your devices (see
  [From a phone](#from-a-phone)).
- **Hugging Face** receives only the AI model downloads.
- **The ministry's Albo informatico** is read only by `npm run albo:update`, run by hand to refresh the list of
  authorised agencies: the app itself never contacts it, and nothing about you is sent.
- **Telegram** (optional): messages go through Telegram's servers, which don't encrypt them end to end. With
  **Messaggi essenziali** (on by default for new profiles) only title, company, place, pay (from the posting or
  estimated from the national agreement), score and link are sent, never the distance from home or the bus times;
  full messages add those and the reasons written by the AI, which mention the name and the experience in the CV.
  The technical warnings («Avvisi tecnici a») say which source or service isn't working, nothing about the person.

Postings are deleted after 90 days, except saved ones and applications; so are map lookups and what was found
about an employer no remaining posting names. Messages already sent stay in the Telegram channel until you delete
them.

## Intended use and responsibility

Job Radar is a **personal tool for job seekers**: it is not for selecting candidates, and must not be used for that.
If you install it for someone else, do it with their consent and show them what their profile contains; they can
ask at any time to delete it (Profilo → Avanzate → Elimina il profilo). Its matches go at once, from the backups
too; its file and CVs wait 30 days in `private/.deleted/` unless you delete that folder (see
[Backups and moving](#backups-and-moving)). Whoever uses it for work (agencies, career advisers, job centres)
handles other people's data and must comply with the GDPR as data controller.

The software is provided as is, without warranty (see [LICENSE](LICENSE)). Whoever turns a source on is responsible
for respecting its terms of use: in particular, LinkedIn's terms don't allow reading its pages automatically.

## How it's made

Job Radar is used every day in a real job search. It is written with the help of
[Claude Code](https://claude.com/claude-code), Anthropic's coding assistant: every change is reviewed and tested,
with automated tests, a test set for the AI (`npm run eval`), CI checks and the privacy rules written in
[CLAUDE.md](CLAUDE.md).

---

## Sources

| Source | Method | Notes |
|---|---|---|
| Jooble | Official API | Free key (Italian keys work on `it.jooble.org`). Searched every 4 hours: each search covers 3 days |
| freehire | Public API, no key | On by default. Company career pages; keyless use is allowed for a tool you run for yourself. Its agent search sends the whole description; its links count clicks by origin (`src=api`, `src=telegram`) and are never opened by the app. Postings it takes from LinkedIn are skipped |
| Adzuna | Official API | Optional, free keys for personal job search (`developer.adzuna.com`). Searched within its free limits (80 calls a day); a slider in Impostazioni makes it search less often, down to once a day; its postings carry the link to Adzuna its terms ask for |
| LinkedIn | Public job search pages | **Off by default.** LinkedIn's terms don't allow automated access; `LINKEDIN_ENABLED=true` turns it on, at your own risk. Logged-out pages only, backs off when asked to slow down |
| Indeed, Subito, Bakeca | Not used | They block automated clients, and we never bypass bot protection |

## Docker details

- `./scripts/start.sh` picks the AI variant (`llm` NVIDIA, `llm-vulkan` AMD/Intel, `llm-cpu`; `PROFILE=…` to force
  one, `PROFILE=none` to use an LLM elsewhere via `LLM_BASE_URL`) and remembers it in `.env` as `LLM_PROFILE`, so
  restarts and updates keep it. It creates `data/`, `private/`, `models/` (or the folders set in `.env`) owned by
  you, writes `UID`, `GID` and a random `LLM_API_KEY` to `.env`, then runs `docker compose --profile … up -d --build`
  and waits until the app answers (the same check as the image's `HEALTHCHECK`), showing its log if it doesn't.
  Before that it stops when run as root, when `HOST` opens the app to the network without `UI_PASSWORD`, when the
  ports are taken by another program, or when the NVIDIA driver is older than the 570 series.
- `data/`, `private/` and `.env` are mounted, never copied into the image. Models live in `models/` (or
  `LLM_MODELS_DIR`); downloads are pinned to a revision and checked by size and sha256.
- The `llm` service runs a pinned llama.cpp build in router mode (`deploy/llm-router.sh`) as your user with no
  capabilities, behind `LLM_API_KEY` and without CORS for other sites, so a web page can't use it.
- Host networking: the app sees your browser as `127.0.0.1`, and only the browser on this computer opening
  `127.0.0.1` or `localhost` skips the password. With `HOST=0.0.0.0`, other devices need `UI_PASSWORD`. A forwarder
  on this computer (e.g. `tailscale serve --bg 4317` for HTTPS, which makes the web app installable on a phone)
  needs `UI_PASSWORD` too; add its name to `ALLOWED_HOSTS`. See [SECURITY.md](SECURITY.md).
- Ready-made images: `ghcr.io/m-bonanno/job-radar` (see `docker-compose.image.yml`).
- Logs: `docker compose logs -f app` (rotated, 3 × 10 MB). Times are in `TZ` (default Europe/Rome).
- Another OpenAI-compatible server (Ollama, LM Studio): `PROFILE=none`, `LLM_BASE_URL`, `LLM_MODEL` and, if it
  wants a token, `LLM_API_KEY`.

## Architecture

```
sources (Jooble, freehire, Adzuna and LinkedIn APIs or pages, jobs added by hand)
        │  polled, deduplicated
        ▼
   SQLite database ──► rule filters (areas, words to avoid, remote abroad)
        │                     │
        │                     ▼
        │            local LLM (llama.cpp): score, reasons, roles, trust;
        │            pay, contract, CCNL, perks read from the posting;
        │            fixed rules on top (anonymous postings, text aimed at the AI)
        ▼                     ▼
   web UI (React + Vite)            Telegram Bot API (optional)
   live list, profile, CV, models   alerts or a daily summary, buttons,
   applications and follow-ups      reminders, weekly summary, health warnings
```

- Node 24 runs the TypeScript server directly (type stripping, no build); Fastify, `node:sqlite`.
- Every request to the LLM waits in one queue in the app: what a page waits for (a letter, a posting added by hand,
  «Come arrivare») first, then the scoring, then background work. `LLM_PARALLEL` (default 1) is how many go at
  once: the server's slots (`-np`).
- Web UI: React + Vite, live updates over Server-Sent Events.
- `shared/` holds the types and rules both apps use (labels, thresholds, pay estimates).

## Bus routes («Come arrivare»)

Each job's details can show how to get there from home by bus and back.

**Any city (GTFS).** Most transport companies publish their timetables as a GTFS feed (a zip of CSV files; the
[Mobility Database](https://mobilitydatabase.org) lists them). Download it and run
`npm run transit:import -- --gtfs <feed.zip>` (Docker: put it in `data/` and run
`docker compose run --rm app npm run transit:import -- --gtfs data/<feed.zip>`). Stops come with their positions;
the kinds of day the app asks about (school or holiday weekday, Saturday, Sunday) are matched to real dates of the
feed. Check the feed's licence before using it.

**Perugia (PDF).** Without a GTFS feed, the importer reads Busitalia's timetable PDFs:

1. Put the timetable PDFs in `data/transit/` (`01_Urbano_PG_Inv.pdf`, `20261109-gimo-orari.pdf`) and run
   `npm run transit:import` (Docker: `docker compose run --rm app npm run transit:import`). It reads the tables from
   the PDFs' word positions (`pdftotext -bbox`), then places every stop (OpenStreetMap stops by name, the local LLM
   for doubtful names, Nominatim, or between the neighbouring stops), checking each choice against the bus times.
   `data/transit/stop-overrides.json` (`{ "STOP NAME": [lat, lon] }`) fixes a stop by hand.
2. The server routes with a Connection Scan over the trips of the chosen day (up to 2 changes, walking up to 1.2 km
   to and from stops and 400 m between them).
3. The workplace is the address typed on the job, else the company on OpenStreetMap (when it has one site in
   town), else an address written in the posting (only when found word for word), else the company's shop nearest
   to the district or village the posting names, else that place's centre, else the town centre.

## Without Docker

1. Node 24 and `poppler-utils` (`pdftotext`); `npm install`.
2. `cp .env.example .env` and fill in the keys (and an `LLM_API_KEY` of your choice).
3. A local LLM server, e.g. llama.cpp:
   `llama-server -m <model>.gguf --host 127.0.0.1 --port 8080 -ngl 99 -c 8192 --jinja --api-key <LLM_API_KEY>`.
4. `npm run build` (web UI), then `npm start` and open http://127.0.0.1:4317.

The systemd units in `deploy/` are no longer maintained.

## Development

- `npm run dev:server` and `npm run dev:web` (Vite on :5173, proxies `/api`). `npm run demo` opens the app with
  invented data on :4320 (no sources, Telegram or maps); `scripts/screenshots.sh` takes the README images from it,
  light and dark, with a mock of the Telegram alerts (`apps/server/demo/telegram.ts`).
- `npm run typecheck` and `npm test` (Node's test runner) before committing: both check the two workspaces, the
  server's tests in `apps/server/test` and the web app's in `apps/web/test` (its logic in `src/lib/`, no browser).
- `npm run eval` scores 37 invented postings with the real prompt and model (fit, trust, roles, and what the
  reasons must never say), reads the facts of some and sums up three company lookups, then compares the results
  with `apps/server/eval/baseline.json` (a full run below it exits with 1): run it before changing the scoring
  prompt, the rules, the facts reader, the company summary or the model.
- Work goes issue → branch → pull request; pull request titles and commits follow
  [Conventional Commits](https://www.conventionalcommits.org/) (lower-case subject, header ≤ 100 characters).
  Merging to `main` runs the checks, then semantic-release creates the next `vX.Y.Z` tag and GitHub release and
  publishes the Docker image. The app shows the latest tag as its version.

Adding a source: see [apps/server/src/sources/README.md](apps/server/src/sources/README.md).

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md); vulnerabilities go through [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). Map data © OpenStreetMap contributors (ODbL); Wikipedia text CC BY-SA; the Qwen3.5 models are
Apache-2.0; llama.cpp is MIT; Brave's logo is a trademark of Brave Software.
