# <img src="apps/web/public/icon.svg" width="40" height="40" alt=""> Job Radar

<p>
  <a href="https://github.com/m-bonanno/job-radar/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/m-bonanno/job-radar?sort=semver&label=release"></a> <a href="https://github.com/m-bonanno/job-radar/actions/workflows/release.yml"><img alt="Checks and release on main" src="https://img.shields.io/github/actions/workflow/status/m-bonanno/job-radar/release.yml?branch=main&label=build"></a> <a href="LICENSE"><img alt="Licence: MIT" src="https://img.shields.io/github/license/m-bonanno/job-radar?label=licence"></a>
  <a href="https://github.com/sponsors/m-bonanno"><img alt="Sponsor on GitHub" src="https://img.shields.io/badge/sponsor-on%20GitHub-ea4aaa?logo=githubsponsors"></a> <a href="https://ko-fi.com/notsosnake"><img alt="Support on Ko-fi" src="https://img.shields.io/badge/support-on%20Ko--fi-ff5e5b?logo=kofi&logoColor=white"></a>
</p>

**The right job postings, not all of them.** Job Radar reads the new job postings of your area every day and
compares them with your CV using an AI that runs **on your own computer**. It tells you how well each posting fits
and why, whether it looks genuine or a waste of time, who is really hiring, the pay (as written, or estimated from
the national collective agreement) and how far it is from home, and learns from the stars you give what you like.
The best ones reach you on Telegram, with the buttons «Salva», «Non mi interessa» and «Ho inviato la candidatura».

Free and open source (MIT). No telemetry: the CV never leaves the computer (unless a profile chooses an AI on the
internet), and nothing reaches the people who wrote the program. The interface is in Italian: it is made for job
seekers in Italy. If it helps you, support it on [GitHub Sponsors](https://github.com/sponsors/m-bonanno) or
[Ko-fi](https://ko-fi.com/notsosnake).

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
- For the AI, a **graphics card with 8 GB** (NVIDIA, or AMD/Intel with Vulkan). Without one it still works, much
  more slowly, with the «Leggero» model.
- About **15 GB of disk**: 7 GB for the programs, 7 GB for the AI model.
- Optional: a free **Jooble key** for more postings (freehire works without a key), and Telegram.

It costs nothing but the electricity of a computer left on: when it has nothing to do, the AI frees the graphics
card. Details, Windows and Mac: [Install and run](docs/install.md).

## Install

```bash
git clone https://github.com/m-bonanno/job-radar.git
cd job-radar
./scripts/start.sh
```

Then open http://127.0.0.1:4317 and follow the **Per iniziare** list: create the profile, download the AI model,
enter the Jooble key, upload the CV. Updating: `./scripts/update.sh`. Telegram, the `.env` file, backups and the
web page **from a phone** (Tailscale or Wi-Fi): [Install and run](docs/install.md#from-a-phone).

## Privacy in short

- **The CV** and your ratings go only to the local AI; profiles, CVs and the database stay on the computer and never
  go into git. A profile can choose **Claude on the internet** instead, with the person's own key or one an admin
  shares (off by default, after a warning): then its CV, ratings and postings go to Anthropic.
- **The home address** is looked up once on OpenStreetMap to find its position; distances and bus routes are
  computed on the computer.
- **OpenStreetMap, Wikipedia and Brave Search** (with your key) receive company names, workplaces and place
  names; **the sources** receive the searches (jobs and towns), and freehire the ids of its postings you still have
  to look at, to know which have closed.
- **GitHub** is asked once a day (again 6 hours later after a failure) for the latest release's number, to say
  when a new version is out (`UPDATE_CHECK=false` turns it off).
- **Telegram** is optional; «Messaggi essenziali», the default, sends no distance from home and no AI reasons.
- Postings are deleted after 90 days (saved ones and applications stay); deleting a profile removes it from the
  backups too.
- It is a personal tool for job seekers, **not for selecting candidates**.

Every request that leaves the computer, and the rules for installing it for someone else: [Privacy](docs/privacy.md).

## Documentation

- [Install and run](docs/install.md): Docker, GPU, Windows and Mac, without Docker, from a phone, several people at
  home, `.env`, updates, backups and moving
- [User guide](docs/user-guide.md): Annunci, Profilo, Gestione, Telegram, filters and sorting, «Come arrivare»
- [Privacy](docs/privacy.md): what leaves the computer, retention, deleting a profile, intended use
- [Architecture](docs/architecture.md): the pipeline, the background loops, the module map
- [Data model](docs/data-model.md): tables and columns, settings, migrations
- [API](docs/api.md): every route and the live events
- [Sources](docs/sources.md): each job source, its etiquette, adding one
- [Scoring](docs/scoring.md): the local AI, the prompt, the fixed rules, the eval
- [Transit](docs/transit.md): bus timetables, routing, where the work is
- [Contributing](docs/contributing.md): issue → branch → pull request, commits, tests, keeping the docs current

The index is [docs/README.md](docs/README.md). Contributing: [CONTRIBUTING.md](CONTRIBUTING.md); security:
[SECURITY.md](SECURITY.md); help: [SUPPORT.md](SUPPORT.md).

## License

[MIT](LICENSE). Map data © OpenStreetMap contributors (ODbL); Wikipedia text CC BY-SA; the Qwen3.5 models are
Apache-2.0; llama.cpp is MIT; Brave's logo is a trademark of Brave Software.
