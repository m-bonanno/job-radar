# <img src="apps/web/public/icon.svg" width="40" height="40" align="absmiddle" alt=""> Job Radar

<a href="https://github.com/m-bonanno/job-radar/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/m-bonanno/job-radar?sort=semver&label=release"></a> <a href="https://github.com/m-bonanno/job-radar/actions/workflows/release.yml"><img alt="Checks and release on main" src="https://img.shields.io/github/actions/workflow/status/m-bonanno/job-radar/release.yml?branch=main&label=build"></a> <a href="LICENSE"><img alt="Licence: MIT" src="https://img.shields.io/github/license/m-bonanno/job-radar?label=licence"></a>

**The right job postings, not all of them.** Job Radar reads the new postings of your area every day, compares them
with your CV and tells you which ones deserve your time, and why. The AI runs **on your own computer**. Free and open
source, for people looking for work in Italy: the interface is in Italian.

**[Download](https://github.com/m-bonanno/job-radar/releases/latest)** · [Try the demo](#install) ·
[Designed with ViraUI](#designed-with-viraui) · [Privacy](#privacy)

<p><a href="https://github.com/m-bonanno/job-radar/raw/main/docs/screenshots/jobs.png"><picture>
<source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/jobs-dark.png"><img src="docs/screenshots/jobs.png" width="100%" alt="The list of postings, the best matches first, and the open one beside it, with its pay, its contract and the reasons for its score">
</picture></a><br>
<sub>Click an image to enlarge it. The person, the postings and the Telegram chat are invented.</sub></p>

## How to read a posting

<p><a href="https://github.com/m-bonanno/job-radar/raw/main/docs/screenshots/card.png"><picture>
<source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/card-dark.png"><img src="docs/screenshots/card.png" width="100%" alt="An open posting, six of its parts numbered as in the list below">
</picture></a></p>

**1** how well it fits you · **2** whether to trust it · **3** who is hiring, and where · **4** pay, contract and
distance from home · **5** why it fits, and what to watch out for · **6** your stars, which teach it what you like

«stima» means the posting doesn't say the pay: Job Radar works it out from the national contract (CCNL).

## Then it helps you apply

It explains the pay, finds the bus or the train, writes the letter from your CV and reminds you to follow up. The best
postings reach you on Telegram, and the whole app opens [on your phone](docs/install.md#from-a-phone).

<p><a href="https://github.com/m-bonanno/job-radar/raw/main/docs/screenshots/pay.png"><picture>
<source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/pay-dark.png"><img src="docs/screenshots/pay.png" width="400" align="top" alt="The facts of a posting: gross and take-home pay, contract, hours, and how the pay was estimated">
</picture></a>&emsp;<a href="https://github.com/m-bonanno/job-radar/raw/main/docs/screenshots/letter.png"><picture>
<source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/letter-dark.png"><img src="docs/screenshots/letter.png" width="400" align="top" alt="The application: the address to write to, the letter's tone and length, the button that writes it">
</picture></a></p>

<p><a href="https://github.com/m-bonanno/job-radar/raw/main/docs/screenshots/telegram.png"><picture>
<source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/telegram-dark.png"><img src="docs/screenshots/telegram.png" width="400" align="top" alt="Three alerts on Telegram, each with its buttons and stars">
</picture></a>&emsp;<a href="https://github.com/m-bonanno/job-radar/raw/main/docs/screenshots/mobile.png"><picture>
<source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/mobile-dark.png"><img src="docs/screenshots/mobile.png" width="400" align="top" alt="The list of postings on a phone">
</picture></a></p>

## Then it shows how your pay grew

Write what each job paid: «La mia carriera» draws it over time, beside prices and the Italian average. From then on, an
open posting says how much more, or less, it would bring you in a month. What you write stays on your computer.

<p><a href="https://github.com/m-bonanno/job-radar/raw/main/docs/screenshots/career.png"><picture>
<source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/career-dark.png"><img src="docs/screenshots/career.png" width="100%" alt="La mia carriera: years of work, how much the pay grew and how much beyond prices, the pay over time as a chart, and the list of what each job paid">
</picture></a></p>

## Designed with ViraUI

Job Radar's interface is built on **[ViraUI](https://viraui.dev)**, the free design system by
**[Mattia Astorino](https://astorinomattia.com)**: its tokens for colours, letters and corners, forty of its
React components, and its charts, which draw your pay over time in «La mia carriera». Thank you, Mattia.

<p><a href="https://github.com/m-bonanno/job-radar/raw/main/docs/screenshots/viraui.png"><picture>
<source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/viraui-dark.png"><img src="docs/screenshots/viraui.png" width="100%" alt="The same page in another theme, eight of ViraUI's components numbered as in the list below">
</picture></a></p>

**1** `ButtonLink` · **2** `IconButton` · **3** `Menu` · **4** `ToggleGroup` · **5** `Title` · **6** `Stack`, `Text` ·
**7** `Button` · **8** `Accordion`. On a phone the open posting becomes a `Dialog.Sheet`.

**One design system, eight looks.** Same page, same components: a theme is one CSS file that gives ViraUI's tokens
other values and draws the score its own way. Try them in the [demo](#install), in Impostazioni → Aspetto.

<p><a href="https://github.com/m-bonanno/job-radar/raw/main/docs/screenshots/themes.png"><picture>
<source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/themes-dark.png"><img src="docs/screenshots/themes.png" width="100%" alt="The list on a phone in the eight themes: Corallo, Cartelline, Stazione, Giornale, Radar, Tonale, Espressivo and Classico">
</picture></a></p>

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

**You only want a look.** The real page on invented data, with no AI and no keys. It needs git and
[Node.js 24](https://nodejs.org):

```bash
git clone https://github.com/m-bonanno/job-radar.git
cd job-radar
npm install && npm run demo
```

Then open http://127.0.0.1:4320.

Updates, backups, Telegram, more people at home: [Install and run](docs/install.md).

## Privacy

Your CV, your ratings and your profile stay on your computer, unless you choose an AI on the internet: Anthropic, or
DeepSeek (servers in China). No telemetry: nothing reaches the people who wrote the program.

What goes out is what a search needs: the jobs and towns to the job sites, your home address (once) and the workplaces
to OpenStreetMap, company names to Wikipedia, a visit to the pages a posting names, the alerts to your own Telegram
chat, a daily check for updates to GitHub. [Every request, one by one](docs/privacy.md).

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
