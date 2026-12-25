# <img src="apps/web/public/icon.svg" width="40" height="40" align="absmiddle" alt=""> Job Radar

<a href="https://github.com/m-bonanno/job-radar/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/m-bonanno/job-radar?sort=semver&label=release"></a> <a href="https://github.com/m-bonanno/job-radar/actions/workflows/release.yml"><img alt="Checks and release on main" src="https://img.shields.io/github/actions/workflow/status/m-bonanno/job-radar/release.yml?branch=main&label=build"></a> <a href="LICENSE"><img alt="Licence: MIT" src="https://img.shields.io/github/license/m-bonanno/job-radar?label=licence"></a>

**The right job postings, not all of them.** Job Radar reads the new postings of your area every day, compares them
with your CV and tells you which ones deserve your time, and why. The AI runs **on your own computer**. Free and open
source, for people looking for work in Italy: the interface is in Italian.

**[Try the demo](https://m-bonanno.github.io/job-radar/demo.html)** ·
[Download](https://github.com/m-bonanno/job-radar/releases/latest) · [What it is, in Italian](https://m-bonanno.github.io/job-radar/) ·
[Designed with ViraUI](#designed-with-viraui) · [Privacy](#privacy)

<p><a href="https://m-bonanno.github.io/job-radar/demo.html"><img src="docs/screenshots/jobs.png" width="100%" alt="The list of postings, the best matches first, and the open one beside it, with its pay, its contract and the reasons for its score. Opens the demo"></a><br>
<sub>Click the picture to try it: the real app in your browser, on invented data. Nothing to install.</sub></p>

## What it does

- **Says how well a posting fits you, and why:** a score from 0 to 100 against your CV, what to watch out for, who is
  hiring and whether to trust it. Your stars teach it what you like.
- **Works out the pay,** gross and take-home. «stima» means the posting doesn't say it, and Job Radar estimates it from
  the national contract (CCNL).
- **Helps you apply:** the bus or the train to get there, the letter written from your CV, a reminder to
  follow up and one before the interview.
- **Reaches you:** the best postings on Telegram, the whole app [on your phone](docs/install.md#from-a-phone).
- **Shows how your pay grew:** [«La mia carriera»](https://m-bonanno.github.io/job-radar/demo.html#carriera) draws it beside
  prices and the Italian average. What you write there stays on your computer.

## Designed with ViraUI

Job Radar's interface is built on **[ViraUI](https://viraui.dev)**, the free design system by
**[Mattia Astorino](https://astorinomattia.com)**: its tokens for colours, letters and corners, forty of its
React components, and its charts, which draw your pay over time in «La mia carriera». Thank you, Mattia.

**One design system, eight looks.** Same page, same components: a theme is one CSS file that gives ViraUI's tokens
other values and draws the score its own way.
**[Try the eight of them](https://m-bonanno.github.io/job-radar/demo.html#impostazioni/aspetto)**.

How the two fit together ([the details](docs/architecture.md#viraui)):

- **ViraUI stays as it comes:** three npm packages at a fixed version, never patched.
- **CSS layers keep the order:** its tokens, the app's layout, its components, then the theme.
- **Every theme is checked,** light and dark: contrast, keyboard, small screens.

## Install

**You are looking for a job.** [Download](https://github.com/m-bonanno/job-radar/releases/latest) the app for Windows 10 or 11,
Linux or a Mac with Apple Silicon, open it and follow **Primi passi**. It isn't signed yet, so the first time you
confirm: on Windows [the browser and the system ask](docs/install.md#the-desktop-app), on a Mac System Settings →
Privacy & Security → «Apri comunque». On Windows it was tried on a clean Windows 11, not yet on people's computers:
[tell us how it went](https://github.com/m-bonanno/job-radar/issues/new?template=install.yml).

**You set it up for someone else,** on a Linux computer that stays on. It needs git, Docker, 15 GB of disk and, better, a
graphics card with 8 GB:

```bash
git clone https://github.com/m-bonanno/job-radar.git
cd job-radar
./scripts/start.sh
```

Then open http://127.0.0.1:4317.

Updates, backups, Telegram, more people at home: [Install and run](docs/install.md).

## Privacy

Your CV, your ratings and your profile stay on your computer, unless you choose an AI on the internet: Anthropic, or
DeepSeek (servers in China). Telegram gets parts of them only [if you ask](docs/privacy.md#telegram). No telemetry:
nothing reaches the people who wrote the program.

What goes out is what a search needs: the jobs and towns to the job sites, your home address (until it is found) and
the workplaces to OpenStreetMap, company names to Wikipedia, a visit to the pages a posting names, the alerts and
reminders to your own Telegram chat, a daily check for updates to GitHub. [Every request, one by
one](docs/privacy.md).

It is a tool for people looking for work, **not for selecting candidates**.

## More

[User guide](docs/user-guide.md) · [All the docs](docs/README.md) · [Help](SUPPORT.md) ·
[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

Also made with React, Node.js, SQLite, [Tauri](https://tauri.app), [llama.cpp](https://github.com/ggml-org/llama.cpp),
[Ollama](https://ollama.com), Qwen3.5 and Qwen 4. If it helps you, support it on
[GitHub Sponsors](https://github.com/sponsors/m-bonanno) or [Ko-fi](https://ko-fi.com/notsosnake).

## License

Job Radar's own code is [MIT](LICENSE). ViraUI (`@viraui/react`, `@viraui/foundation`, `@viraui/charts`) is free but
proprietary: it is shipped unmodified with its author's permission, and a fork must follow
[ViraUI's own terms](https://viraui.dev/terms-conditions). The Qwen3.5, Qwen 4 and Qwen3-Embedding models are Apache-2.0,
llama.cpp is MIT, the fonts are OFL. Map data © OpenStreetMap contributors (ODbL); Wikipedia text CC BY-SA; Brave's logo
is a trademark of Brave Software.
