# <img src="apps/web/public/icon.svg" width="40" height="40" align="absmiddle" alt=""> Job Radar

<a href="https://github.com/m-bonanno/job-radar/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/m-bonanno/job-radar?sort=semver&label=release"></a> <a href="https://github.com/m-bonanno/job-radar/actions/workflows/release.yml"><img alt="Checks and release on main" src="https://img.shields.io/github/actions/workflow/status/m-bonanno/job-radar/release.yml?branch=main&label=build"></a> <a href="LICENSE"><img alt="Licence: MIT" src="https://img.shields.io/github/license/m-bonanno/job-radar?label=licence"></a>

**The right job postings, not all of them.** Job Radar reads the new job postings of your area every day, compares
them with your CV and tells you which ones deserve your time, and why. The AI that does it runs **on your own
computer**. Free, open source, no telemetry. It is made for job seekers in Italy: the interface is in Italian.

**[Download](https://github.com/m-bonanno/job-radar/releases/latest)** · [Try the demo](#try-it-in-two-minutes) ·
[User guide](docs/user-guide.md) · [Privacy](#privacy-in-short)

<p><a href="https://github.com/m-bonanno/job-radar/raw/main/docs/screenshots/jobs.png"><picture>
<source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/jobs-dark.png"><img src="docs/screenshots/jobs.png" width="100%" alt="The list of postings, the best matches first, and the open one beside it, with its pay, its contract and the reasons for its score">
</picture></a><br>
<sub>Click an image to enlarge it. The person, the postings and the Telegram chat are invented.</sub></p>

## How to read a posting

<p><a href="https://github.com/m-bonanno/job-radar/raw/main/docs/screenshots/card.png"><picture>
<source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/card-dark.png"><img src="docs/screenshots/card.png" width="100%" alt="An open posting, six of its parts numbered as in the list below">
</picture></a></p>

1. **How well it fits**, from 0 to 100 and in words: «Molto adatto» is a very good match with your CV.
2. **Whether to trust it**: «Affidabile» looks genuine. Suspicious ones (a fee to pay, commission-only pay, someone
   collecting CVs) are hidden and never sent to you.
3. **Who is hiring and where**, and if it is on site, hybrid or remote. When an agency published it for someone else,
   it says so.
4. **The pay**, take-home a month and gross a year, **the contract and how far from home**. «stima» means the posting
   doesn't say it: Job Radar estimates it from the national collective agreement (CCNL).
5. **Why**: what matches your CV, and what to watch out for.
6. **Your stars**: they teach it what you like.

## Before you apply

The rest opens under the posting's own words: how the pay was worked out, who the employer is, the trip there by bus or
train (with your area's timetables), and a cover letter the AI writes from your CV, in the tone and length you choose. Then
Job Radar keeps track of your applications, reminds you to follow up and prepares you for the interview.

<p><a href="https://github.com/m-bonanno/job-radar/raw/main/docs/screenshots/pay.png"><picture>
<source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/pay-dark.png"><img src="docs/screenshots/pay.png" width="400" align="top" alt="The facts of a posting: gross and take-home pay, contract, hours, and how the pay was estimated">
</picture></a>&emsp;<a href="https://github.com/m-bonanno/job-radar/raw/main/docs/screenshots/letter.png"><picture>
<source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/letter-dark.png"><img src="docs/screenshots/letter.png" width="400" align="top" alt="The application: the address to write to, the letter's tone and length, the button that writes it">
</picture></a></p>

## On your phone

The best postings reach you on Telegram, with buttons to save them, hide them, say you applied or give them stars. The
whole page opens on the phone too ([how](docs/install.md#from-a-phone)).

<p><a href="https://github.com/m-bonanno/job-radar/raw/main/docs/screenshots/telegram.png"><picture>
<source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/telegram-dark.png"><img src="docs/screenshots/telegram.png" width="400" align="top" alt="Three alerts on Telegram, each with its buttons and stars">
</picture></a>&emsp;<a href="https://github.com/m-bonanno/job-radar/raw/main/docs/screenshots/mobile.png"><picture>
<source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/mobile-dark.png"><img src="docs/screenshots/mobile.png" width="400" align="top" alt="The list of postings on a phone">
</picture></a></p>

## Install the desktop app

**If you are looking for a job**: a download and a double click, no terminal. For Windows 10 or 11, Linux, and Macs
with Apple Silicon (M1 or later, with macOS 14 for Ollama, the program that runs the AI).

1. [Download](https://github.com/m-bonanno/job-radar/releases/latest) the file for your computer:
   `Job-Radar-X.Y.Z-Windows.exe`, `-Mac.dmg`, `-Linux.deb` (Ubuntu, Debian, Mint) or `-Linux.AppImage`.
2. Install it: open the `.exe`; drag Job Radar from the `.dmg` into Applications; `sudo apt install ./…deb`, or
   make the AppImage executable. It isn't signed yet: Windows asks first («Ulteriori informazioni» → «Esegui
   comunque»), and so does the Mac (System Settings → Privacy & Security → «Apri comunque»).
3. Open Job Radar and create the profile. **Primi passi** then goes through the CV, [Ollama](https://ollama.com)
   (free; the page shows how to install it) and its model, the home address and Telegram.

On Windows nobody has tried it yet: [tell us how it went](https://github.com/m-bonanno/job-radar/issues/new?template=install.yml).
Starting with the computer, the tray, updates: [Install → The desktop app](docs/install.md#the-desktop-app).

## Install with Docker

**If you set it up for a relative or a friend**, on a Linux computer that stays **on**: it needs git, Docker, about
15 GB of disk and, better, a graphics card with 8 GB (NVIDIA, or AMD/Intel with Vulkan). Without one it still works,
much more slowly, with the «Leggero» model.

```bash
git clone https://github.com/m-bonanno/job-radar.git
cd job-radar
./scripts/start.sh
```

Then open http://127.0.0.1:4317 and follow **Primi passi**. Updating: `./scripts/update.sh`. Telegram, `.env`,
backups, several people: [Install and run](docs/install.md).

## Try it in two minutes

**If you only want a look**: the real web page on invented data, with no keys, no AI and no Docker. It needs git and
[Node.js 24](https://nodejs.org).

```bash
git clone https://github.com/m-bonanno/job-radar.git
cd job-radar
npm install && npm run demo
```

Then open http://127.0.0.1:4320.

## Privacy in short

Unless you choose an AI on the internet, your CV, your ratings and your profile never leave your computer; distances
and bus routes are worked out there too. Nothing reaches the people who wrote the program. What goes out, and to whom:

| To | What it gets |
|---|---|
| **OpenStreetMap** | The home address, once, to find its position; then company names, workplaces and place names |
| **Wikipedia, Brave Search** (with your key) | Company names; Brave also the town |
| **The pages a posting names** (its own, the company's site) | A visit, to find the workplace's address and who the employer is |
| **The job sources** | The searches (jobs and towns). To know which postings have closed: the ids of those to see or saved (freehire, ClicLavoro Veneto), the titles of those saved (Adzuna) |
| **Telegram** (optional) | The alerts, by default («Messaggi essenziali») without the distance from home or the AI's reasons; a «Preparati al colloquio» sheet only when you send it |
| **GitHub** | Once a day, and on «Controlla adesso», the question of which release is the latest (`UPDATE_CHECK=false` turns it off); «Aggiorna ora» downloads it |
| **Mobility Database, Hugging Face, Ollama** | Nothing about you: they give the bus timetables and the AI models you choose |
| **Anthropic**, or **DeepSeek** (servers in China) | Only if a profile chooses their AI instead of the local one: its CV, ratings and postings. Off by default, after a warning, with the person's own key (or, for Claude, one an admin shares) |

Postings are deleted after 90 days (saved ones and applications stay); deleting a profile removes it from the backups
too. It is a personal tool for job seekers, **not for selecting candidates**. Every request that leaves the computer,
and the rules for installing it for someone else: [Privacy](docs/privacy.md).

## Documentation

- **Using it:** [Install and run](docs/install.md), [User guide](docs/user-guide.md), [Privacy](docs/privacy.md),
  [help](SUPPORT.md)
- **How it works:** [Architecture](docs/architecture.md), [Scoring](docs/scoring.md) (the AI and the fixed rules),
  [Sources](docs/sources.md), [Transit](docs/transit.md), [Data model](docs/data-model.md), [API](docs/api.md)
- **Working on it:** [How work flows](docs/contributing.md), [Contributing](CONTRIBUTING.md), [Security](SECURITY.md),
  [index of the docs](docs/README.md)

## Built with

The interface is made with [ViraUI](https://viraui.dev), React and Vite, the server with Node.js and SQLite, the
desktop app with [Tauri](https://tauri.app). The AI is Qwen3.5, run by
[llama.cpp](https://github.com/ggml-org/llama.cpp) or [Ollama](https://ollama.com).

If it helps you, support it on [GitHub Sponsors](https://github.com/sponsors/m-bonanno) or
[Ko-fi](https://ko-fi.com/notsosnake).

## License

Job Radar's own code is [MIT](LICENSE). ViraUI (`@viraui/react`, `@viraui/foundation`) is free but proprietary, not
under MIT: it is shipped unmodified with its author's permission, and a fork must follow ViraUI's own terms. The
Qwen3.5 and Qwen3-Embedding models are Apache-2.0, llama.cpp is MIT, the fonts are OFL. Map data © OpenStreetMap
contributors (ODbL); Wikipedia text CC BY-SA; Brave's logo is a trademark of Brave Software.
