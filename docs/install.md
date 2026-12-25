# Install and run

Two ways, both on a computer of yours:

- **[The desktop app](#the-desktop-app)**: Windows, Mac or Linux, installed with a double click. For most people.
- **[Docker](#with-docker-what-you-need)**: a Linux computer that stays on, for whoever is handy with a terminal.

Only want a look? The [demo](https://m-bonanno.github.io/job-radar/demo.html) runs in the browser, on invented postings.

## The desktop app

Take the file for your system from the [latest release](https://github.com/m-bonanno/job-radar/releases/latest):

| System | File | Installing |
|---|---|---|
| Windows 10 or 11 | `Job-Radar-X.Y.Z-Windows.exe` | Open it; it needs no administrator rights |
| Mac with Apple Silicon (M1 or later), macOS 11 or later (13.3 for its AI) | `Job-Radar-X.Y.Z-Mac.dmg` | Open it and drag Job Radar into Applications |
| Ubuntu, Debian, Mint, Pop!_OS | `Job-Radar-X.Y.Z-Linux.deb` | `sudo apt install ./Job-Radar-X.Y.Z-Linux.deb` |
| Other Linux (x86-64) | `Job-Radar-X.Y.Z-Linux.AppImage` | `chmod +x` the file, then open it |

The app isn't signed yet, so it is stopped the first time:

- **Windows, in Edge**: «non viene scaricato di frequente». Move over the file in the list of downloads, then «…» →
  «Mantieni» → the arrow beside «Elimina» → «Conserva comunque».
- **Windows, when it opens**: if a blue window appears, «Ulteriori informazioni» → «Esegui comunque».
- **Mac**: System Settings → Privacy & Security → «Apri comunque».

It was tried on Linux, on a Mac and on a clean Windows 11, not yet on people's Windows computers:
[tell us how it went](https://github.com/m-bonanno/job-radar/issues/new?template=install.yml).

**The first time** it asks for a name, a town and the jobs to look for. Then «Primi passi» goes through the rest,
and every step can wait:

1. **The CV**, a PDF. It stays on this computer.
2. **The AI** is in the app: only its model is to be downloaded, the one the app proposes for this computer (7 GB with
   an 8 GB graphics card, else 3 GB). Then it times an invented posting and says how long one takes here; over three
   minutes, also [what you can do](#without-a-graphics-card).
3. **The sources.** freehire is on from the start. Add Jooble: its free key comes by email, and with freehire alone some
   searches find nothing.
4. **The home address** and **Telegram**, both optional.

**Good to know**

- Closing the window only hides it, and the searches go on. To stop it: «Esci» in the menu of its icon (in the
  tray, or in the Mac's menu bar), or Impostazioni → App sul computer → «Spegni Job Radar».
- It starts with the computer; the same menu turns that off.
- On GNOME the icon needs the «AppIndicator and KStatusNotifierItem Support» extension, which Ubuntu already has.
- Only its window opens without a password: a browser on the same computer needs `UI_PASSWORD`
  ([Security](../SECURITY.md)).
- `Ctrl +`, `Ctrl −` and `Ctrl 0` change the size of the text (`Cmd` on a Mac).
- **Another AI**: set `LLM_BASE_URL` in the `.env`, for example `http://127.0.0.1:11434` for Ollama. Whoever set the app up
  with Ollama keeps it.
- On Linux the graphics card needs `libvulkan1`; without it the AI runs on the processor.
- If it can't start, its message says why and what to do, such as going back to a copy of the database.

**Where your files are** (Impostazioni → App sul computer → «Apri la cartella dei dati»):

| System | `.env`, `data/`, `private/`, `models/` | The rest |
|---|---|---|
| Linux | `~/.local/share/io.github.m-bonanno.job-radar` (the log in `logs`) | `~/.config/io.github.m-bonanno.job-radar` |
| Windows | `%APPDATA%\io.github.m-bonanno.job-radar` | `%LOCALAPPDATA%\io.github.m-bonanno.job-radar` (the log in `logs`) |
| Mac | `~/Library/Application Support/io.github.m-bonanno.job-radar` | `~/Library/Logs/io.github.m-bonanno.job-radar` (the log), `~/Library/WebKit/io.github.m-bonanno.job-radar` |

**Uninstalling.** On Windows: Settings → Apps. On a Mac and on Linux untick «Avvia con il computer» first, then
move the app to the Bin, run `sudo apt remove job-radar` or delete the AppImage. Your files stay, and they are
personal (CVs, the home's position, the Telegram token): to remove them too, delete the folders above. Ollama, if
you use it, is a program of its own, uninstalled apart.

**Building it** takes Rust 1.95 or later, Node 24.7 or later and `npm ci --prefix apps/desktop`; on Linux also
`sudo apt install libwebkit2gtk-4.1-dev libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev`. Then `npm
run build:desktop` writes the installers in `apps/desktop/src-tauri/target/release/bundle/`.

## With Docker: what you need

- A computer with **Linux, git and Docker** that stays on.
- For the AI, a **graphics card with 8 GB**: NVIDIA (driver 570 or later, and the [NVIDIA Container
  Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html)), or AMD
  and Intel with Vulkan.
- About **15 GB of disk**, half for the programs and half for the AI model. The largest model, Qwen 4 35B, wants 33 GB
  more, a card with 16 GB and 32 GB of memory.
- Optional: a free [Jooble key](https://it.jooble.org/api/about) for more postings, and Telegram.

It costs only the electricity. When there is nothing to do, the AI frees the graphics card.

### Without a graphics card

- **The «Leggero» model** runs on the processor, much more slowly: a minute a posting, or more.
- **An AI on the internet**, Claude or DeepSeek, paid by use with your own key: Profilo → AI e voti → «Quale AI
  usa». First read [what it receives](privacy.md#an-ai-on-the-internet).
- **No AI at all**: Job Radar still searches, applies your rules and follows your applications, but gives no
  scores.

## With Docker: install

```bash
git clone https://github.com/m-bonanno/job-radar.git
cd job-radar
./scripts/start.sh
```

Then open http://127.0.0.1:4317 and create the profile: «Primi passi» goes through the rest.

The script creates the folders and the `.env` file, picks the AI for your graphics card (NVIDIA, or AMD with 4 GB or
more), starts everything and waits until it answers. To pick the AI yourself, once: `PROFILE=llm ./scripts/start.sh`
(NVIDIA), or `llm-vulkan` (AMD, Intel), `llm-cpu`, or `none` when the AI runs elsewhere.

**Telegram.** Impostazioni → Telegram lists the steps to create a bot, and takes its token. Then each person
presses «Collega Telegram» in Profilo → Avvisi, and «Avvia» in the chat. A channel works too: make the bot its
administrator. If you install Job Radar for someone else, choose your own chat in «Avvisi tecnici»: the technical
problems come to you.

### Docker details

- Your data stays outside the image: `data/`, `private/`, `.env`, and the AI models in `models/`.
- **Another AI server**: `PROFILE=none`, and `LLM_BASE_URL` in `.env`. Ollama (`http://127.0.0.1:11434`) is
  recognised by itself. Any other that speaks OpenAI's API (LM Studio) needs `LLM_MODEL` too, and `LLM_API_KEY` if
  it wants a token.
- **Ready-made images**: `ghcr.io/m-bonanno/job-radar`, with `docker-compose.image.yml`.
- **Logs**: `docker compose logs -f app` (or `llm`).
- The systemd units in `deploy/` are no longer maintained. Never run them next to Docker: they use the same ports.

## Updating

«Nuova versione» in the header (on a narrow window or a phone, a dot on the status icon) says when there is one, and
how to update your install. Job Radar copies its
database before a new version starts.

| Installed with | Update with |
|---|---|
| The desktop app | «Aggiorna ora», behind «Nuova versione» or the status icon |
| Docker | `./scripts/update.sh`, which goes back to the version before if the new one doesn't start |
| The ready-made image | `docker compose -f docker-compose.yml -f docker-compose.image.yml --profile llm pull`, then the same with `up -d`; `APP_VERSION` is the new version, or `latest` |
| No Docker | `git fetch --tags`, `git checkout` the newest tag, `npm install`, `npm run build`, then start it again |

If the desktop app can't update, install the new version over the old one. An AppImage up to 0.59.0 updates but
doesn't open again by itself: open it.

## Docker on Windows and Mac (not tried yet)

[The desktop app](#the-desktop-app) is simpler. This should work too, but nobody has tried it: [tell us how it
went](https://github.com/m-bonanno/job-radar/issues/new?template=install.yml).

**Windows 10 or 11**

1. In PowerShell as administrator: `wsl --install`, then restart.
2. Install [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/) 4.34 or later with the
   WSL2 engine. In Settings → Resources turn on WSL integration for Ubuntu, and Network → «Enable host networking».
3. In the Ubuntu terminal, in your Linux home (not under `/mnt/c`), do the [install above](#with-docker-install).
   With an NVIDIA card the up-to-date driver for Windows is enough.
4. If the browser asks for a password, set `UI_PASSWORD` in the `.env` file.

**Mac with Apple Silicon.** Docker can't use its graphics card there, so the AI runs in Ollama.

1. Install [Ollama](https://ollama.com), and Docker Desktop 4.34 or later with «Enable host networking» on.
2. In the `.env` file: `LLM_BASE_URL=http://host.docker.internal:11434`.
3. `PROFILE=none ./scripts/start.sh`, then download «Equilibrato» in Impostazioni → Modello AI.

## Without Docker

1. With Node 24.7 or later: `npm install`, then `cp .env.example .env` and fill it in.
2. Start an AI server. Ollama: `LLM_BASE_URL=http://127.0.0.1:11434` in `.env`. Or llama.cpp: `llama-server -m
   <model>.gguf --host 127.0.0.1 --port 8080 -c 8192 --jinja --api-key <LLM_API_KEY>`.
3. `npm run build && npm start`, then open http://127.0.0.1:4317.

`poppler-utils` is needed only to import Perugia's bus timetables from their PDFs ([Transit](transit.md)).

## From a phone

The simplest way is **Telegram**: the postings arrive there, with their buttons. To open the page itself there are
two ways.

**With [Tailscale](https://tailscale.com)**, free for personal use, it is encrypted, works away from home and
reaches only your devices (recommended, not tried yet):

1. Install Tailscale on the computer and on the phone, with the same account.
2. On the computer: `sudo tailscale serve --bg 4317`. The first time it asks you to turn on HTTPS, then it prints
   an address like `https://computer-name.your-tailnet.ts.net`.
3. In the `.env` file: `ALLOWED_HOSTS=computer-name.your-tailnet.ts.net`, a password in `UI_PASSWORD`, and
   `HOST=127.0.0.1`. Then `./scripts/start.sh`.
4. On the phone open that address, enter the password and choose «Install app» in Chrome's menu.

The computer's Tailscale name ends up in public lists of certificates: choose one that says nothing about you.

**On the same Wi-Fi**, in the desktop app: Impostazioni → Dal telefono → «Apri al telefono», with a password of at
least 10 characters. With Docker: `HOST=0.0.0.0` and `UI_PASSWORD` in the `.env` file, then `./scripts/start.sh`.
Impostazioni shows the address to open. It is plain HTTP: whoever is on the same Wi-Fi can read the password and
the postings. Windows asks about «Node.js JavaScript Runtime», the app's engine: press «Consenti» (after a «no»,
tick `job-radar-node.exe` in «Consenti app attraverso Windows Firewall»).

Never open a port on the router for Job Radar.

## Several people at home

With `AUTH_MODE=household` in the `.env` file, then `./scripts/start.sh` (in the desktop app: Impostazioni →
Persone → «Accendi «Più persone in casa»») the page asks «Chi sei?», and each person sees only their own postings.
The first person is created on this computer and manages Job Radar. The rest is in the [User
guide](user-guide.md#several-people-at-home-chi-sei).

## The `.env` file

`./scripts/start.sh` creates it from [`.env.example`](../.env.example), which explains every line; the desktop app
writes its own, explained in Italian. A key set in Impostazioni wins over the one in the file.

Not in the example, because you rarely need them:

| Variable | What |
|---|---|
| `PORT` | The page's port (4317) |
| `LINKEDIN_POLL_MINUTES` | How often LinkedIn is searched, if on ([Sources](sources.md)) |
| `LLM_API_KEY`, `LLM_PROFILE`, `UID`, `GID` | Written by `start.sh`: the local AI's key, which AI it starts, the user the containers run as |
| `LLM_MODELS_DIR`, `JOB_RADAR_DATA`, `JOB_RADAR_PRIVATE` | Docker: other places for `models/`, `data/` and `private/` |
| `JOB_RADAR_HOME` | No Docker: one folder for `.env`, `data/`, `private/` and `models/`. Set it in the environment, since the file is inside it |
| `DATA_DIR`, `PRIVATE_DIR`, `MODELS_DIR`, `WEB_DIST` | No Docker: one of those folders, or the built page, elsewhere |
| `JOB_RADAR_LOCAL_TOKEN`, `JOB_RADAR_PACKAGE` | Set by the desktop app and by the image, never by hand |

## Backups and moving

Every day Job Radar copies its database and the CVs into `data/backups/` and keeps the last 7 days. It also copies
the database before each new version, and keeps the last 3. These copies are on the same disk: put them on a USB
stick from time to time.

**Going back to a copy**

1. Stop Job Radar: `docker compose stop app`, or «Esci» in the desktop app.
2. Put the copy you want from `data/backups/` in place of `data/job-radar.db`.
3. Delete `data/job-radar.db-wal` and `data/job-radar.db-shm`, if they are there.
4. Start it: `docker compose start app`, or open the desktop app.

To go back to an older version too, take the copy made before the update (`job-radar-v0.26.1-before-v0.27.0.db` is
the database as 0.26.1 left it). Instead of step 4, `git checkout v0.26.1` and `./scripts/start.sh`, or install
that release of the desktop app.

**Moving to another computer.** Copy `data/`, `private/` and `.env`; the AI model is downloaded again. Take all of
`private/`: without its `.secret-box.key` the keys of an AI on the internet must be entered again. With Docker, first
delete the lines `UID`, `GID`, `LLM_PROFILE`, `VIDEO_GID` and `RENDER_GID` from the copied `.env`: they describe the
old computer, and `start.sh` writes the new one's. From Docker to the desktop app, delete `LLM_BASE_URL` instead: it is
the address of Docker's AI, and with it the app doesn't start its own.

**A profile deleted by mistake** waits 30 days in `private/.deleted/`. Copy its `profiles/<id>.json` into
`private/profiles/` and its `cv/<id>/` into `private/cv/`, then restart. It comes back without its old postings.
