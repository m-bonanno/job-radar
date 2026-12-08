# Install and run

Job Radar runs on a computer of yours, in one of two ways:

- **[The desktop app](#the-desktop-app)** for Windows, Mac and Linux, installed with a double click: for most people.
- **Docker Compose** on a Linux computer that stays on, one container for the app and one for the local AI: for whoever
  is handy with computers (from «With Docker: what you need» on).

This page is for whoever installs it; the person looking for work only needs the web page and Telegram
([User guide](user-guide.md)).

## The desktop app

A program installed with a double click on Windows, Mac and Linux, for people who don't use a terminal. Each release
attaches its installers to the [releases page](https://github.com/m-bonanno/job-radar/releases/latest):

| System | File | Installing |
|---|---|---|
| Windows 10 or 11 | `Job-Radar-X.Y.Z-Windows.exe` | Open it. It installs for the current user, without administrator rights. |
| Mac with Apple Silicon (M1 or later), macOS 11 or later; macOS 14 for the AI on the computer (Ollama) | `Job-Radar-X.Y.Z-Mac.dmg` | Open it and drag Job Radar into Applications. |
| Ubuntu, Debian, Mint, Pop!_OS | `Job-Radar-X.Y.Z-Linux.deb` | `sudo apt install ./Job-Radar-X.Y.Z-Linux.deb` |
| Other Linux (x86-64) | `Job-Radar-X.Y.Z-Linux.AppImage` | `chmod +x` the file, then open it. |

Windows and macOS don't know who made it yet (it isn't signed): Windows SmartScreen asks first («Ulteriori
informazioni» → «Esegui comunque»), and so does the Mac the first time (System Settings → Privacy & Security →
«Apri comunque»). It was tried by hand on Linux and, from 0.54.0, on a Mac with Apple Silicon; on Windows nobody
has tried it yet: tell us how it went with an
[installation report](https://github.com/m-bonanno/job-radar/issues/new?template=install.yml), working or not.
Two faults of 0.53.0, fixed in 0.54.0: its `.deb` doesn't install on a computer that already has Node from a package
(«trying to overwrite '/usr/bin/node'»: take that release's AppImage), and on a Mac its server stops as soon as it
starts (`FatalProcessOutOfMemory` in `server.log`). 0.53.0 has no «Aggiorna ora»: install the new version over it
by hand. On a Mac, move the old app to the Bin first; if the crash comes back and the log's lines say `MacOS/node`
(0.54.0's Node is `job-radar-node`), the old app is still the one starting.

**The first time**, the window opens by itself and asks for a name, a town and the jobs to look for. Then **Primi
passi** go through the rest, one thing a screen (each can be skipped with «Salta per ora»; the same **Primi passi**
box above the postings keeps what is left and opens the guide at the next step):

1. **Upload the CV** (PDF): it stays on this computer.
2. **Install and open [Ollama](https://ollama.com)**, the free program that runs the AI on this computer (the page
   shows the steps for this system), then **download the AI model** (about 7 GB for «Consigliato»): Ollama fetches
   it. A graphics card makes it much faster (NVIDIA on Windows and Linux; a Mac with Apple Silicon uses its own);
   without one, choose the «Leggero» model, or an AI on the internet for a profile (see «Without a graphics card»
   below).
3. **The sources**: freehire is on from the start and needs no key; the Jooble key, optional, goes in Impostazioni →
   Fonti, as with Docker.
4. **The home address** (for the distance of each posting) and **Telegram** (the best postings on the phone), both
   optional.

**Only its window opens without a password.** Every account of a computer reaches `127.0.0.1`, so the app gives its
window a new secret at each start ([SECURITY.md](../SECURITY.md)). A browser on the same computer needs `UI_PASSWORD`
in the `.env`, as a phone does.

**Trying it without the real data:** the demo ([README](../README.md#try-it-in-two-minutes)) shows the same page on
invented postings.

A pull request that changes the app builds it on the three systems too (the «Desktop app» check), and the installers
stay a week among that run's artifacts.

- **What it is:** a small program ([Tauri](https://tauri.app)) that starts the one-file server with its own copy of
  Node (`job-radar-node`, beside the app; in `/usr/bin` from the `.deb`), and an icon in the tray (on a Mac, in the
  menu bar) with «Apri Job Radar», «Avvia con il computer» and «Esci». The last two are also in Impostazioni →
  «App sul computer» (shown only in the app's window, to whoever manages Job Radar), as a tick and «Spegni Job
  Radar». GNOME shows tray icons only with the «AppIndicator and KStatusNotifierItem Support» extension (Ubuntu has
  it on); without it, opening the app again brings the window back, and «Spegni Job Radar» in Impostazioni stops it.
- **Notifications:** «Notifiche sul computer» at the bottom of the bell's list (off until turned on) shows the
  bell's new rows as the system's notifications, also with the window closed (Tauri's notification plugin).
- **The window:** once the server answers, the page shows in a window of its own: the same page as
  http://127.0.0.1:4317 in a browser, or on a phone. Closing the window hides it: the searches and the alerts go on
  until «Esci», and «Apri Job Radar» (or opening the app again) brings it back. The first close says so in a message
  (that Job Radar stays on, starts with the computer while that is on, and that «Spegni Job Radar» in Impostazioni
  or «Esci» in the icon's menu stops it), then hides the window; a `close-explained` file in the app's config
  folder (`~/.config/io.github.m-bonanno.job-radar` on Linux, the app-data folder below on Windows and a Mac) keeps
  it from being said again. Links to other sites (the postings,
  the maps, Telegram) open in the default browser; a file the page saves (the CSV export) goes to the Downloads
  folder, and a message says where. The window needs the system's webview: WebView2 on Windows (part of Windows 11
  and of an up-to-date Windows 10; the installer downloads it when it is missing, which needs the internet), WebKit
  on a Mac, WebKitGTK on Linux (a dependency of the `.deb`, inside the AppImage). If the window can't be made, the
  page opens in the browser instead. The window has no title bar of the system's: the page's header is it, with the
  Mac's three buttons at its left, or, on Windows and Linux, the page's own buttons at its right (in the theme of
  Impostazioni → Aspetto); the header moves the window, and on Windows and Linux the window's edges resize it. Only the
  page under the header scrolls, so «Chiudi» stays in the window's corner. The
  text grows and shrinks as in a browser: Ctrl + and Ctrl − (Cmd on a Mac), or Ctrl and the mouse wheel; Ctrl 0 goes
  back to normal. The page also follows the text size chosen in the system.
- **The AI:** [Ollama](https://ollama.com), at `http://127.0.0.1:11434`; Impostazioni → Modello AI says how to install
  it. `LLM_BASE_URL` in the app's `.env` points elsewhere.
- **The person's files:** `.env`, `data/`, `private/` and `models/` are in the app-data folder,
  `io.github.m-bonanno.job-radar` in `~/.local/share` (Linux), `%APPDATA%` (Windows) or `~/Library/Application Support`
  (Mac); Impostazioni → «App sul computer» → «Apri la cartella dei dati» shows it with the `.env` picked out, and
  Stato → «Copie di sicurezza» has «Apri la cartella delle copie». The first start writes a `.env` with every
  advanced setting off and explained in Italian (phone access, sign-in per person, the port, the update check;
  private to the account on Linux and Mac), never over an existing one. The window's own storage is in a `webview` folder beside them (Linux), in
  `%LOCALAPPDATA%\io.github.m-bonanno.job-radar\webview` (Windows) or in `~/Library/WebKit` (Mac). The server's log,
  `server.log`, is in its `logs` folder on Linux, in `%LOCALAPPDATA%\io.github.m-bonanno.job-radar\logs` on Windows and
  in `~/Library/Logs/io.github.m-bonanno.job-radar` on a Mac.
- **It starts with the computer** from the first time it is opened, without opening the window: the searches and the
  alerts need it running. «Avvia con il computer» in the tray turns that off, and the choice stays. While it is on,
  the entry is written again at every start, so it names the app where it is now (first opened from the Mac's disk
  image, or an AppImage moved since).
- **Opened again** while it runs, it brings its window forward; asked for while the server is still starting (the
  first start, the tray, opening it again), a small «Job Radar · Si sta avviando…» window shows until the server
  answers, then the app's window opens in its place. If the port is taken (by Job Radar in Docker, for
  instance), it says so and closes; `PORT` in its `.env` moves it.
- **If the server stops** after running a minute or more, it is started again; sooner, the app says why in Italian and
  closes. Quitting closes the server's input, and the server stops by itself (or is stopped after 5 s).
- **If it doesn't start**, the message says what happened and what can be done: a damaged database offers
  «Ripristina la copia» with the date of the newest copy that reads whole (the damaged file stays in `data/` as
  `job-radar-damaged-<when>.db`, and the app starts again with the copy), or «Apri la cartella dei dati» when there
  is none; a version whose database update failed offers «Scarica la versione precedente» (its release page); a
  full disk or a folder that can't be written, the data folder. «Dettagli» shows the last lines of the log, with
  «Segnala il problema» (a new issue on GitHub, in the browser, with only the version and the system filled in). By
  hand: [Backups → going back to a copy](#backups-and-moving).
- **Updating:** the updates button next to the logo (or Stato → «Aggiornamenti») → **«Aggiorna ora»** when a new version is out. The app downloads it from the
  release, checks that it is signed with the project's key, stops the server, installs it and starts again; the page
  follows how far it is, the window comes back by itself (if it was open), and the files above stay. On Windows the
  installer shows its progress; installed from the `.deb`, Linux asks for the password. If installing fails, the app
  starts again with the version it had; if the update can't be done, the page says why and links the releases: install
  the new download over the old one. The first desktop app, 0.53.0, has no button: install a newer one over it once.
  An AppImage up to 0.59.0 installs the update but doesn't open again by itself (#258): open it again, it is already
  the new version.
- **Uninstalling:** on Windows from Settings → Apps; its uninstaller also removes the start-with-the-computer entry,
  and deletes the files above only if its «delete the application data» box is ticked. On a Mac (the app to the Bin)
  and on Linux (`sudo apt remove job-radar`, or deleting the AppImage), untick «Avvia con il computer» first; the
  files stay in their folder. They are personal: the CVs, the profiles with the home's position, the database and
  its copies, the `.env` with the Telegram token and the keys, and the sealed keys with the file that opens them. To
  remove them too, after uninstalling:
  - Linux: `rm -rf ~/.local/share/io.github.m-bonanno.job-radar ~/.config/io.github.m-bonanno.job-radar`
  - Mac: `rm -rf ~/Library/Application\ Support/io.github.m-bonanno.job-radar ~/Library/Logs/io.github.m-bonanno.job-radar`
    (and the window's storage, `~/Library/WebKit/io.github.m-bonanno.job-radar`)
  - Windows: delete the `io.github.m-bonanno.job-radar` folders in `%APPDATA%` and `%LOCALAPPDATA%`

  Ollama and its models are a program of their own: `ollama rm <model>` deletes a model (`ollama list` names them),
  and Ollama is uninstalled like any program.

**Building it:** Rust 1.95 or later, Node 24.7 or later (from nodejs.org or a Linux package: its binary goes into the
app), the Tauri CLI (`npm ci --prefix apps/desktop`) and, on Linux,
`sudo apt install libwebkit2gtk-4.1-dev libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev`. Then
`npm run build:desktop` (options for `tauri build` after `--`, e.g. `-- --bundles deb`): it builds the web page, puts
the one-file server and the Node running the script (as `job-radar-node`, the name in `tauri.conf.json`) among the
app's files, and writes the installers in `apps/desktop/src-tauri/target/release/bundle/`.


## With Docker: what you need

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

**Without a graphics card**, a profile can use an AI on the internet instead, paid by use: Claude, with the
person's own Anthropic API key, or DeepSeek, with the person's own key; for either, a household key an admin sets in
Impostazioni → «AI su internet» works too (Profilo → AI e voti → «Quale AI usa»: [what it sends](privacy.md#what-leaves-your-computer)). The
local AI stays the default and the recommended choice; a few things that are no profile's (the details of older
postings while idle, «Aggiorna le aziende») still need it.

**With no AI at all**, Job Radar still searches the sources, applies the profile's rules (zones, words to avoid) and
keeps the saved postings and the applications with their reminders, but scores nothing: «Da vedere» lists every
posting, nearest or newest first, with no score, reasons or pay estimate, and Telegram brings them only in the daily
summary ([User guide](user-guide.md#annunci-the-postings)).

## With Docker: install

```bash
git clone https://github.com/m-bonanno/job-radar.git
cd job-radar
./scripts/start.sh
```

The script checks Docker, prepares the folders and the `.env` file (with a random key for the local AI), picks the
AI build that suits the graphics card and starts everything. Then open http://127.0.0.1:4317 and create the profile:
**Primi passi** go through the CV, the AI model, the sources, the home and Telegram; enter the Jooble key in
Impostazioni → Fonti degli annunci.

**Telegram:** create a bot with @BotFather (Impostazioni → Telegram lists the steps) and paste its token there (Job Radar asks Telegram at once: a wrong token isn't saved, a right one shows «Collegato al bot @nome»). Then
each person taps «Collega Telegram» in Profilo → Avvisi and presses «Avvia» in the chat it opens: the postings arrive
in their private chat with the bot, no channel needed. A channel still works: add the bot as an administrator of it
and Job Radar finds it by itself. If you install it for someone else, press «Avvia» in your own private chat with the
bot and choose it in «Avvisi tecnici»: the technical warnings come to you, not to their chat.

### What `start.sh` does

- It picks the AI variant (`llm` NVIDIA, `llm-vulkan` AMD/Intel, `llm-cpu`; `PROFILE=…` forces one, `PROFILE=none`
  uses an LLM elsewhere via `LLM_BASE_URL`) and remembers it in `.env` as `LLM_PROFILE`, so restarts and updates
  keep it.
- It creates `data/`, `private/`, `models/` (or the folders set in `.env`) owned by you, writes `UID`, `GID` and a
  random `LLM_API_KEY` to `.env`, then runs `docker compose --profile … up -d --build` and waits until the app
  answers (the same check as the image's `HEALTHCHECK`), showing its log if it doesn't.
- Before that it stops when run as root, when `HOST` opens the app to the network without `UI_PASSWORD`, when the
  ports are taken by another program, or when the NVIDIA driver is older than the 570 series.

### Docker details

- `data/`, `private/` and `.env` are mounted, never copied into the image. Models live in `models/` (or
  `LLM_MODELS_DIR`); downloads are pinned to a revision and checked by size and sha256.
- The `llm` service runs a pinned llama.cpp build in router mode (`deploy/llm-router.sh`) as your user with no
  capabilities, behind `LLM_API_KEY` and without CORS for other sites, so a web page can't use it. It unloads the
  model after 5 idle minutes. It holds two models at a time, the AI and the optional comparing model («Confronto tra
  annunci» in Modello AI), which runs on the processor (`deploy/llm-presets.ini`).
- Host networking: the app sees your browser as `127.0.0.1`, and only the browser on this computer opening
  `127.0.0.1` or `localhost` skips the password. With `HOST=0.0.0.0`, other devices need `UI_PASSWORD`, of at least
  10 characters (a shorter one works, but Stato asks for a longer one). A forwarder
  on this computer (e.g. `tailscale serve --bg 4317` for HTTPS, which makes the web app installable on a phone)
  needs `UI_PASSWORD` too; add its name to `ALLOWED_HOSTS`. See [SECURITY.md](../SECURITY.md).
- Ready-made images: `ghcr.io/m-bonanno/job-radar` (see `docker-compose.image.yml`).
- Logs: `docker compose logs -f app` (rotated, 3 × 10 MB). Times are in `TZ` (default Europe/Rome).
- Ollama instead of the AI container: `PROFILE=none` and `LLM_BASE_URL=http://127.0.0.1:11434`. Job Radar
  recognises it by itself; download the model in Impostazioni → Modello AI (Ollama fetches it from its library).
- Another OpenAI-compatible server (LM Studio): `PROFILE=none`, `LLM_BASE_URL`, `LLM_MODEL` and, if it wants a
  token, `LLM_API_KEY`.
- The systemd units in `deploy/` are no longer maintained. Never run them next to Docker (same ports).

## Updating

`./scripts/update.sh` moves to the latest release (never code that hasn't passed the release checks), starts it and
waits until it answers; if the new version doesn't start, the previous one is started again. Before a new version
first starts, Job Radar makes a copy of its database. Then the old versions' images are removed, as they take
gigabytes.

With the **ready-made image** (`docker-compose.image.yml`): set `APP_VERSION` to the new release (or leave
`latest`), then run `docker compose -f docker-compose.yml -f docker-compose.image.yml --profile llm pull` and the same
with `up -d`. **Without Docker:** `git fetch --tags`, `git checkout` the newest `vX.Y.Z` tag, `npm install`,
`npm run build`, then start it again. **The one-file server**: download the new release. **The desktop app**:
«Aggiorna ora» in the updates button next to the logo ([The desktop app](#the-desktop-app)).

The updates button next to the logo (and Stato → «Aggiornamenti») says when a new version is out, and how to update
this kind of install. Job Radar asks GitHub once a day, and when «Controlla adesso» is pressed (at most once a minute); `UPDATE_CHECK=false` in `.env` turns that off. On Mondays the technical warnings chat hears of it too, when
one is set in Impostazioni → Telegram; otherwise the weekly summary gets a line.

## Docker on Windows and Mac (not tried yet)

On Windows and Mac [the desktop app](#the-desktop-app) is simpler. Docker should work there as below, but **these
paths haven't been tried yet**: if you try one, tell us how it went with an
[installation report](https://github.com/m-bonanno/job-radar/issues/new?template=install.yml), working or not.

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

1. Install Ollama.
2. Install Docker Desktop (4.34+) and turn on «Enable host networking».
3. In the `.env` file: `LLM_BASE_URL=http://host.docker.internal:11434`.
4. `PROFILE=none ./scripts/start.sh` (only the app, without the AI container).
5. In Impostazioni → Modello AI, download «Consigliato»: Ollama fetches it.

## Without Docker

1. Node 24.7 or newer (for its argon2); `npm install`. `poppler-utils` (`pdftotext`) only to import the Perugia bus
   timetables from their PDFs ([Transit](transit.md)): CVs are read without it.
2. `cp .env.example .env` and fill in the keys (and an `LLM_API_KEY` of your choice).
3. A local LLM server, e.g. llama.cpp:
   `llama-server -m <model>.gguf --host 127.0.0.1 --port 8080 -ngl 99 -c 8192 --jinja --api-key <LLM_API_KEY>`;
   or Ollama, with `LLM_BASE_URL=http://127.0.0.1:11434` in `.env`.
4. `npm run build` (web UI), then `npm start` and open http://127.0.0.1:4317.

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
then run `./scripts/start.sh`. In the desktop app: Impostazioni → «Dal telefono», a password of 10 characters at
least, «Apri al telefono»; the app writes both lines in its `.env` and starts again for a few seconds («Chiudi
l'accesso dal telefono» turns `HOST` off again and keeps the password for next time). The address to open is shown in Impostazioni → Dal telefono (VPN tunnels and Docker
bridges are left out). It is plain HTTP: whoever is on the same Wi-Fi can read the password and the postings, and
Impostazioni says so. `HOST=0.0.0.0` also listens on the computer's other networks, VPNs included (they still need
the password). From the browser's menu you can add it to the home screen; it opens in the browser, since installing
it as an app needs HTTPS. Never open ports on the router.

## Several people at home

Job Radar can serve more than one person looking for work. With `AUTH_MODE=household` in the `.env` file (then
restart with `./scripts/start.sh`; in the desktop app Impostazioni → Persone → «Accendi «Più persone in casa»» does
it), the page asks «Chi sei?»: each person taps their name and, if they chose one,
types a PIN. The first person is created on this computer and manages Job Radar (Impostazioni, Stato, «Persone»);
the others are added in Impostazioni → Persone, as admins or as people who only see Annunci and Profilo. From
another device the household's password (`UI_PASSWORD`) is asked once at sign-in, instead of the browser's own box,
and the device stays signed in for 60 days after its last use; an admin needs a PIN to enter from there. The
default, `AUTH_MODE=none`, is the single-person install described above. See the
[User guide](user-guide.md#several-people-at-home-chi-sei) and [SECURITY.md](../SECURITY.md).

## The `.env` file

`./scripts/start.sh` creates it from [`.env.example`](../.env.example), which explains every line. Keys can also be
set in Impostazioni: a value set in the app wins over `.env`, and clearing it in the app falls back to `.env`.

| Variable | What |
|---|---|
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | The bot and the channel for the alerts (also in Impostazioni → Telegram) |
| `JOOBLE_API_KEY`, `JOOBLE_HOST` | Jooble's free key and its country host (`it.jooble.org`) |
| `ADZUNA_APP_ID`, `ADZUNA_APP_KEY` | Adzuna's free keys (optional; on when both are set) |
| `BRAVE_API_KEY` | Brave Search, to look employers up on the web (optional) |
| `LINKEDIN_ENABLED`, `FREEHIRE_ENABLED`, `CLICLAVORO_ENABLED` | Sources switched on or off (LinkedIn and ClicLavoro Veneto off, freehire on by default; Impostazioni wins) |
| `POLL_MINUTES`, `JOOBLE_POLL_MINUTES`, `LINKEDIN_POLL_MINUTES` | How often the sources are searched ([Sources](sources.md)) |
| `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`, `LLM_PARALLEL` | The AI server: address (Ollama is recognised by itself), model name (for servers other than llama.cpp and Ollama), key, requests at a time |
| `LLM_PROFILE`, `LLM_MODELS_DIR` | Which AI container `start.sh` starts, and where models are kept |
| `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY` | Only for `npm run eval -- --cloud …` with a Claude or a DeepSeek model (it costs money); the app never reads them: a profile's key goes in Profilo → «Quale AI usa», the household's (Claude only) in Impostazioni → «AI su internet» |
| `HOST`, `PORT`, `UI_PASSWORD`, `ALLOWED_HOSTS` | Where the web page listens, the password for other devices, extra names (Tailscale) |
| `AUTH_MODE` | `none` (default): no sign-in; `household`: each person signs in with their name and PIN ([above](#several-people-at-home)) |
| `NOMINATIM_ENABLED`, `NOMINATIM_URL`, `NOMINATIM_EMAIL`, `OVERPASS_URL` | OpenStreetMap lookups ([Privacy](privacy.md)) |
| `UPDATE_CHECK` | `false`: GitHub isn't asked about new versions ([Updating](#updating)) |
| `JOB_RADAR_LOCAL_TOKEN` | Set by the desktop app at each start, not by hand: only its window counts as this computer, needing no password ([SECURITY.md](../SECURITY.md)) |
| `JOB_RADAR_PACKAGE` | Set by the Docker image, `docker-compose.image.yml`, the one-file server and the desktop app, not by hand: how this copy is updated, for Stato (the desktop app: Ollama is its AI when `LLM_BASE_URL` isn't set) |
| `TZ` | Time zone for summaries, reminders and the times shown (default Europe/Rome) |
| `JOB_RADAR_DATA`, `JOB_RADAR_PRIVATE`, `UID`, `GID` | Docker: the data folders and the user the containers run as |
| `JOB_RADAR_HOME` | Without Docker: one folder for `.env`, `data/`, `private/` and `models/` (default: the project folder). Set it in the environment, not in `.env`, which is inside it. When a folder can't be written, the app stops with a message: the `chown` command in the project folder, plain words with `JOB_RADAR_HOME` and on Windows |
| `DATA_DIR`, `PRIVATE_DIR`, `MODELS_DIR`, `WEB_DIST` | Without Docker: one of those folders elsewhere, or the built web page (the one-file server of `npm run bundle:server` finds it beside itself; there `WEB_DIST` comes from the environment only) |

## Backups and moving

Job Radar copies its database every day into `data/backups/` (the last 7 copies) and before a new version first
starts (the last 3, named after both versions: `job-radar-v0.26.1-before-v0.27.0.db` is the database as 0.26.1 left
it). The Stato page says when the last copy was made, and links «Going back to a copy» below; when there has been none for two days, or the disk is almost
full, Job Radar says so there and in the «Avvisi tecnici» chat. The copies are on the same disk: copy
`data/backups/` to a USB stick from time to time.

The profiles are in the database, so in its copies. Their CVs are copied every day too, into
`data/backups/profiles-YYYY-MM-DD/` (the last 7 days), laid out as in `private/`. A deleted profile waits 30 days
in `private/.deleted/`: to bring it back, copy its `profiles/<id>.json` into `private/profiles/` and its `cv/<id>/`
folder into `private/cv/`, then restart the app; it comes back under a new id, without its old postings.

**Moving** Job Radar to another computer, or keeping a copy elsewhere: copy `data/`, `private/` and `.env`; the AI
model is downloaded again. The keys of an AI on the internet are sealed by `private/.secret-box.key`: without it (a
database copied alone) each profile that uses one asks for its key again. Job Radar never replaces that file when
it is damaged: put back a copy, or delete it and enter the keys again.

**Going back to a copy:** stop the app (`docker compose stop app`), replace `data/job-radar.db` with the one in
`data/backups/`, delete `data/job-radar.db-wal` and `data/job-radar.db-shm` if they exist, then
`docker compose start app`. To go back to the version before an update as well, restore its copy and run
`git checkout v0.26.1` (that version) and `./scripts/start.sh` instead. In the desktop app: «Esci» from its icon,
then the same files in its data folder (Impostazioni → «App sul computer» → «Apri la cartella dei dati»); to go back
to a version, install it from its release page. When the app can't start, its message offers the copy itself.

Deleting a profile also removes it from the backups: see [Privacy → Retention and deletion](privacy.md#retention-and-deletion).
