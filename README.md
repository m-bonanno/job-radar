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
- **Whoever installs it**: the job seeker themself, with the desktop app (a download and a double click), or a
  relative or friend who is handy with computers, with Docker on a Linux computer that stays on.

## Install the desktop app

For Windows 10 or 11, Macs with Apple Silicon (M1 or later; the AI on the computer, Ollama, needs macOS 14) and Linux.
No terminal needed.

1. From the [latest release](https://github.com/m-bonanno/job-radar/releases/latest), download the file for your
   computer: `Job-Radar-X.Y.Z-Windows.exe`, `-Mac.dmg`, `-Linux.deb` (Ubuntu, Debian, Mint) or `-Linux.AppImage`.
2. Install it: open the `.exe`; drag Job Radar from the `.dmg` into Applications; `sudo apt install ./…deb`, or
   make the AppImage executable. It isn't signed yet: Windows asks first («Ulteriori informazioni» → «Esegui
   comunque»), and so does the Mac (System Settings → Privacy & Security → «Apri comunque»).
3. Open Job Radar: it opens in a window of its own, and its icon stays in the tray (on a Mac, in the menu bar):
   closing the window leaves it searching. Create the profile: **Primi passi** then go through the CV,
   [Ollama](https://ollama.com) (the free program that runs the AI; the page shows how) and its model, the home
   address and Telegram.

It starts with the computer and searches while it is on; the updates button next to the logo → «Aggiorna ora» updates it. On Windows nobody
has tried it yet: tell us how it went
([installation report](https://github.com/m-bonanno/job-radar/issues/new?template=install.yml)).
More: [Install → The desktop app](docs/install.md#the-desktop-app).

## Install with Docker

For a computer with **Linux, git and Docker** that stays **on**, with a **graphics card with 8 GB** for the AI
(NVIDIA, or AMD/Intel with Vulkan; without one it still works, much more slowly, with the «Leggero» model) and about
**15 GB of disk**. It costs nothing but the electricity: when it has nothing to do, the AI frees the graphics card.

```bash
git clone https://github.com/m-bonanno/job-radar.git
cd job-radar
./scripts/start.sh
```

Then open http://127.0.0.1:4317 and follow **Primi passi**. Updating: `./scripts/update.sh`. Telegram, `.env`,
backups, the page **from a phone**: [Install and run](docs/install.md#from-a-phone).

## Try it in two minutes

Without installing anything for real: the demo runs the real web page on invented data, with no keys, no AI and
no Docker. It needs git and [Node.js 24](https://nodejs.org).

```bash
git clone https://github.com/m-bonanno/job-radar.git
cd job-radar
npm install
npm run build
npm run demo
```

Then open http://127.0.0.1:4320.

## Privacy in short

- **The CV** and your ratings go only to the local AI; profiles, CVs and the database stay on the computer and never
  go into git. A profile can choose an **AI on the internet** instead, Claude or DeepSeek, with the person's own key
  (or, for Claude, one an admin shares; off by default, after a warning): then its CV, ratings and postings go to
  Anthropic or to DeepSeek (servers in China).
- **The home address** is looked up once on OpenStreetMap to find its position; distances and bus routes are
  computed on the computer, with timetables downloaded from the Mobility Database when chosen (its catalogue is
  filtered here: the position isn't sent).
- **OpenStreetMap, Wikipedia and Brave Search** (with your key) receive company names, workplaces and place
  names; **the sources** receive the searches (jobs and towns), and freehire and ClicLavoro Veneto the ids of their postings you still have
  to look at, to know which have closed (Adzuna the titles of its postings you saved, to know which it still lists).
- **GitHub** is asked once a day (and on «Controlla adesso») for the latest release's number (`UPDATE_CHECK=false`
  turns it off), and gives the desktop app its new version when you press «Aggiorna ora».
- **Telegram** is optional; «Messaggi essenziali», the default, sends no distance from home and no AI reasons (a «Preparati al colloquio» sheet goes only when you send it).
- Postings are deleted after 90 days (saved ones and applications stay); deleting a profile removes it from the
  backups too.
- It is a personal tool for job seekers, **not for selecting candidates**.

Every request that leaves the computer, and the rules for installing it for someone else: [Privacy](docs/privacy.md).

## Documentation

- [Install and run](docs/install.md): the desktop app, Docker, GPU, from a phone, several people, updates, backups
- [User guide](docs/user-guide.md): Annunci, Profilo, Gestione, Telegram, filters and sorting, «Come arrivare»
- [Privacy](docs/privacy.md): what leaves the computer, retention, deleting a profile, intended use
- [Architecture](docs/architecture.md): the pipeline, the background loops, the module map
- [Data model](docs/data-model.md): tables and columns, settings, migrations
- [API](docs/api.md): every route and the live events
- [Sources](docs/sources.md): each job source, its etiquette, adding one
- [Scoring](docs/scoring.md): the local AI, the prompt, the fixed rules, the eval
- [Transit](docs/transit.md): bus timetables, routing, where the work is
- [Contributing](docs/contributing.md): issue → branch → pull request, commits, tests, keeping the docs current

Index: [docs/README.md](docs/README.md). [Contributing](CONTRIBUTING.md), [security](SECURITY.md), [help](SUPPORT.md).

## License

[MIT](LICENSE). Map data © OpenStreetMap contributors (ODbL); Wikipedia text CC BY-SA; the Qwen3.5 and
Qwen3-Embedding models are Apache-2.0; llama.cpp is MIT; Brave's logo is a trademark of Brave Software;
the interface's theme and controls are ViraUI's (`@viraui/react`, `@viraui/foundation`): free but proprietary,
not under MIT, shipped unmodified with its author's permission (a fork must follow ViraUI's own terms);
the Geist font is OFL.
