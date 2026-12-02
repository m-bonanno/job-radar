# Job Radar

**Gli annunci giusti, non tutti gli annunci.** Job Radar legge ogni giorno gli annunci di lavoro nuovi della tua
zona e li confronta con il CV usando un'intelligenza artificiale che gira **sul tuo computer**. Ti dice quanto ogni
annuncio è adatto e perché, se sembra serio o una perdita di tempo, chi assume davvero, lo stipendio (scritto o stimato
dal contratto nazionale) e quanto è lontano da casa. I migliori arrivano su Telegram, con i pulsanti «Salva», «Non mi
interessa» e «Ho inviato la candidatura».

Gratuito e open source (MIT). Nessuna telemetria: il CV non esce dal computer, e niente arriva a chi ha scritto il
programma. L'interfaccia è in italiano.

<p>
  <img src="docs/screenshots/jobs.png" alt="La lista degli annunci: punteggio a parole, stipendio, motivi dell'AI" width="68%">
  <img src="docs/screenshots/mobile.png" alt="La stessa lista sul telefono" width="28%">
</p>
<sub>Demo con dati inventati (<code>npm run demo</code>): la persona e gli annunci non esistono.</sub>

## Per chi è

- **Chi cerca lavoro in Italia**, soprattutto in un mercato locale (uffici, negozi, servizi), e vuole meno annunci
  anonimi, finti o lontani. Usa Telegram e, quando serve, la pagina web.
- **Chi lo installa**: di solito un familiare o un amico con un po' di pratica di computer. L'installazione richiede
  una mezz'ora e un terminale; dopo, tutto si fa dalla pagina web.

## Cosa serve

- Un computer con **Linux e Docker**, che resti **acceso** (il radar lavora quando il computer è acceso).
- Per l'AI, una **scheda video con 8 GB** (NVIDIA, oppure AMD/Intel con Vulkan). Senza scheda video funziona lo
  stesso, ma molto più lentamente, con il modello «Leggero».
- Circa **15 GB di spazio**: 7 GB per i programmi, 7 GB per il modello AI.
- Una **chiave Jooble** gratuita ([it.jooble.org/api/about](https://it.jooble.org/api/about)). Telegram è facoltativo.

**Quanto costa:** niente, a parte la corrente del computer acceso. Quando non lavora, l'AI libera la scheda video.

## Installazione

```bash
git clone https://github.com/m-bonanno/job-radar.git
cd job-radar
./scripts/start.sh
```

Lo script controlla Docker, prepara le cartelle e il file `.env`, sceglie la versione dell'AI adatta alla scheda
video e avvia tutto. Poi apri http://127.0.0.1:4317 e segui l'elenco **Per iniziare**: crea il profilo, scarica il
modello AI, inserisci la chiave Jooble, carica il CV. Per Telegram crea un bot con @BotFather, aggiungilo come
amministratore del tuo canale: Job Radar trova il canale da solo (Impostazioni → Telegram).

**Aggiornare:** `./scripts/update.sh`. Prima di avviare una versione nuova, Job Radar fa una copia del database.

### Windows e Mac (guide non ancora provate)

Job Radar è sviluppato e usato su Linux. Su Windows e Mac dovrebbe funzionare così, ma **queste strade non sono
ancora state provate**: se le provi, racconta com'è andata in una [issue](../../issues).

**Windows 10/11 (WSL2)**
1. In PowerShell come amministratore: `wsl --install`, poi riavvia (installa Ubuntu).
2. Installa [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/) (4.34 o più recente) con il
   motore WSL2; in Settings → Resources → WSL integration attiva Ubuntu, in Settings → Resources → Network attiva
   «Enable host networking».
3. Con una scheda NVIDIA basta il driver NVIDIA per Windows aggiornato: Docker Desktop la passa ai container.
4. Nel terminale di Ubuntu, nella tua cartella Linux (non in `/mnt/c`): `git clone …`, `cd job-radar`,
   `./scripts/start.sh`. Poi apri http://127.0.0.1:4317 nel browser di Windows; se chiede una password, impostala in
   `UI_PASSWORD` nel file `.env`.

**Mac (Apple Silicon)**
Docker su Mac non può usare la scheda video: l'AI va fatta girare fuori da Docker con
[Ollama](https://ollama.com), che usa la GPU del Mac.
1. Installa Ollama e scarica un modello Qwen3.5 da 9B (il nome esatto è su ollama.com, per esempio `qwen3.5:9b`).
2. Installa Docker Desktop (4.34+) e attiva «Enable host networking».
3. Nel file `.env`: `LLM_BASE_URL=http://host.docker.internal:11434/v1` e `LLM_MODEL=` con il nome del modello.
4. `PROFILE=none ./scripts/start.sh` (solo l'app, senza il container dell'AI).

## Dal telefono

Il modo più semplice è **Telegram**: gli annunci arrivano lì, con i pulsanti. Per aprire anche la pagina web dal
telefono, sulla stessa rete Wi-Fi, scrivi nel file `.env` `HOST=0.0.0.0` e una password in `UI_PASSWORD`, poi
`./scripts/start.sh`. L'indirizzo da aprire compare in Impostazioni → Dal telefono. La rete di casa vede il traffico
in chiaro: per usarlo fuori casa, o per più sicurezza, usa una VPN come [Tailscale](https://tailscale.com) o
WireGuard invece di aprire porte sul router.

**Come app sul telefono** (guida non ancora provata). Dal menu del browser puoi sempre aggiungere Job Radar alla
schermata Home: si apre nel browser. Per installarlo come app, a schermo intero, Chrome vuole HTTPS, che un
indirizzo della rete di casa non ha. Il modo più semplice è Tailscale, gratuito per uso personale:

1. Installa Tailscale sul computer e sul telefono, con lo stesso account.
2. Sul computer: `sudo tailscale serve --bg 4317`. La prima volta chiede di attivare HTTPS per la tua rete
   Tailscale (segui il link); poi stampa un indirizzo come `https://nome-pc.tuo-tailnet.ts.net`.
3. Nel file `.env`: `ALLOWED_HOSTS=nome-pc.tuo-tailnet.ts.net` e una password in `UI_PASSWORD`, poi
   `./scripts/start.sh`.
4. Dal telefono apri quell'indirizzo, scrivi la password e dal menu di Chrome scegli «Installa app».

Funziona anche fuori casa e lo vedono solo i tuoi dispositivi collegati a Tailscale. Chi passa da lì deve comunque
scrivere la password.

## Backup e trasloco

Job Radar copia il database ogni giorno in `data/backups/` (le ultime 7 copie) e prima di ogni aggiornamento. Per
spostarlo su un altro computer, o per salvarlo altrove, basta copiare `data/`, `private/` e `.env`; il modello AI si
scarica di nuovo. Per tornare a una copia: ferma l'app (`docker compose stop app`), sostituisci `data/job-radar.db`
con quella in `data/backups/`, cancella `data/job-radar.db-wal` e `data/job-radar.db-shm` se ci sono, riavvia.

## Cosa fa

- **Fonti**: [freehire](https://freehire.me) (pagine lavora-con-noi delle aziende, senza chiave),
  [Jooble](https://jooble.org/api/about) (API ufficiale, chiave gratuita) e, se vuoi,
  [Adzuna](https://developer.adzuna.com) (API ufficiale, chiavi gratuite). LinkedIn si può accendere ma è spento
  di default (vedi [Sources](#sources)). Subito, Bakeca e Indeed bloccano i programmi automatici: non vengono letti.
- **Filtri**: zone accettate ed escluse (quartieri e paesi vicini suggeriti da OpenStreetMap), parole da evitare,
  doppioni tra le fonti.
- **Valutazione con l'AI locale** (llama.cpp): adattamento 0-100 a parole, motivi, problemi, ruoli, serietà
  dell'annuncio; stipendio, contratto, orario, CCNL, esperienza e benefit letti dal testo. Gli annunci anonimi di
  chi non è un'agenzia per il lavoro autorizzata sono segnati «Sospetto» e non partono su Telegram.
- **Stipendio**: come scritto, o stimato dai minimi del CCNL (segnato «stima»), anche netto in busta.
- **Chi è l'azienda**: il suo sito (dall'email o dai link dell'annuncio), la pagina Wikipedia e, con una chiave
  [Brave Search](https://brave.com/search/api/) facoltativa, una ricerca sul web, riassunti in una frase. Le
  aziende trovate prima della chiave si possono cercare di nuovo da Impostazioni (al massimo 900 ricerche al mese,
  distribuite sulle settimane);
  il logo di Brave sulla scheda dice che l'azienda è stata cercata così (il logo è un marchio di Brave Software).
  Il «chi è» si aggiorna ogni 30 giorni da sito e Wikipedia; Brave solo dopo 3 mesi (si cambia in Impostazioni).
- **Pagina web**: lista in tempo reale con i nuovi dall'ultima visita in cima, filtri, salvati, candidature con
  promemoria per sollecitare, lettere di presentazione scritte dal CV, annunci aggiunti a mano (testo o link).
  Una barra sotto l'intestazione dice cosa sta facendo in sottofondo; «Stato» mostra tutto (fonti, prossime
  ricerche, oggi e 7 giorni, AI, limiti gratuiti). Tema chiaro o scuro in Impostazioni → Aspetto.
- **Telegram**: un messaggio per annuncio con i pulsanti, oppure un riepilogo al giorno; promemoria per le
  candidature senza risposta; un riepilogo ogni lunedì; un avviso se qualcosa smette di funzionare.
- **Autobus** («Come arrivare»): percorso casa-lavoro con gli autobus, dagli orari della tua città in formato
  GTFS (quello che pubblica la maggior parte delle aziende di trasporto) o dai PDF di Perugia (vedi
  [Autobus](#autobus-come-arrivare)); nascosto se non ci sono orari.

## Privacy: cosa esce dal computer

- **Il CV** va solo all'AI locale. `private/` (profili, CV, indirizzo di casa) e `data/` (database) restano sul
  computer e non vanno mai su git.
- **L'indirizzo di casa** viene cercato **una volta** su OpenStreetMap (Nominatim), quando lo inserisci, per
  trovarne la posizione; dopo restano sul computer solo le coordinate, e distanze e percorsi si calcolano qui. Il
  pulsante «Apri in Google Maps» di un percorso apre Google Maps nel browser con casa e destinazione: solo se lo premi.
- **OpenStreetMap** (Nominatim; Overpass su overpass-api.de, overpass.kumi.systems come riserva) riceve nomi di
  aziende, indirizzi di lavoro, nomi di paesi e di fermate. Le ricerche in background vanno al massimo una ogni 15
  secondi, come chiede la [policy](https://operations.osmfoundation.org/policies/nominatim/); `NOMINATIM_ENABLED=false`
  le spegne.
- **Le fonti** (Jooble, freehire, Adzuna e LinkedIn se accesi) ricevono le ricerche: lavori e paesi.
- **Le pagine degli annunci**: per gli annunci con punteggio da 50 in su la pagina originale viene letta una volta,
  dichiarando chi siamo, per trovare l'indirizzo del posto di lavoro. Mai le pagine di Jooble e di LinkedIn, né i link
  di freehire e Adzuna (contano i click per le aziende: un robot ne conterebbe di finti).
- **Wikipedia** e, con la chiave, **Brave Search** ricevono i nomi delle aziende (Brave anche il paese
  dell'annuncio); i risultati di Brave non vengono conservati, solo il riassunto. Il sito dell'azienda, quando
  l'annuncio lo nomina, viene letto una volta. Un annuncio aggiunto con un link viene letto da quel link.
- **Hugging Face** riceve solo il download dei modelli AI.
- **Telegram** (facoltativo): i messaggi passano dai server di Telegram, che non li cifra end-to-end. Con
  **Messaggi essenziali** (attivi di default per i profili nuovi) partono solo titolo, azienda, luogo, punteggio e
  link; i messaggi completi aggiungono i motivi scritti dall'AI, che citano il nome e le esperienze del CV.

Gli annunci vengono cancellati dopo 90 giorni, tranne quelli salvati e le candidature. I messaggi già inviati
restano nel canale Telegram finché non li cancelli.

## Uso previsto e responsabilità

Job Radar è uno **strumento personale per chi cerca lavoro**: non serve, e non va usato, per selezionare candidati.
Se lo installi per un'altra persona, fallo con il suo consenso e mostrale cosa contiene il suo profilo; può
chiedere in ogni momento di cancellarlo (Profilo → Avanzate → Elimina il profilo). Chi lo usa per lavoro (agenzie,
orientatori, sportelli) tratta dati di altre persone e deve rispettare il GDPR come titolare del trattamento.

Il software è fornito così com'è, senza garanzie (vedi [LICENSE](LICENSE)). Chi accende una fonte è responsabile
di rispettarne i termini d'uso: in particolare i termini di LinkedIn non permettono la lettura automatica delle sue
pagine.

## Come è fatto

Job Radar è nato per aiutare una persona vicina nella sua ricerca di lavoro e viene usato ogni giorno. È scritto con
l'aiuto di [Claude Code](https://claude.com/claude-code), l'assistente di programmazione di Anthropic: ogni modifica
è rivista e provata, con test automatici, un set di prova per l'AI (`npm run eval`), controlli in CI e regole sulla
privacy scritte in [CLAUDE.md](CLAUDE.md).

---

## In English

Self-hosted job alerts for Italian job seekers: new postings from job boards, filtered by area and words to avoid,
read by a **local** LLM against the CV (fit 0-100 with reasons, how genuine the posting looks, who really hires,
pay as written or estimated from the national contract, distance from home), in a web UI on your own computer and,
optionally, on a private Telegram channel. Requirements, install and privacy are above, in Italian: Linux with
Docker, ideally a GPU with 8 GB, `./scripts/start.sh`.

### Sources

| Source | Method | Notes |
|---|---|---|
| Jooble | Official API | Free key (Italian keys work on `it.jooble.org`). Searched every 4 hours: each search covers 3 days |
| freehire | Public API, no key | On by default. Company career pages; keyless use is allowed for a tool you run for yourself. Its agent search sends the whole description; its links count clicks by origin (`src=api`, `src=telegram`) and are never opened by the app. Postings it takes from LinkedIn are skipped |
| Adzuna | Official API | Optional, free keys for personal job search (`developer.adzuna.com`). Searched within its free limits (80 calls a day); a slider in Impostazioni makes it search less often, down to once a day; its postings carry the link to Adzuna its terms ask for |
| LinkedIn | Public job search pages | **Off by default.** LinkedIn's terms don't allow automated access; `LINKEDIN_ENABLED=true` turns it on, at your own risk. Logged-out pages only, backs off when asked to slow down |
| Indeed, Subito, Bakeca | Not used | They block automated clients, and we never bypass bot protection |

### Docker details

- `./scripts/start.sh` picks the AI variant (`llm` NVIDIA, `llm-vulkan` AMD/Intel, `llm-cpu`; `PROFILE=…` to force
  one, `PROFILE=none` to use an LLM elsewhere via `LLM_BASE_URL`), creates `data/`, `private/`, `models/` owned by
  you, writes `UID`, `GID` and `LLM_API_KEY` to `.env`, then runs `docker compose --profile … up -d --build`.
- `data/`, `private/` and `.env` are mounted, never copied into the image. Models live in `models/` (or
  `LLM_MODELS_DIR`); downloads are pinned to a revision and checked by size and sha256.
- The `llm` service runs a pinned llama.cpp build in router mode (`deploy/llm-router.sh`) as your user with no
  capabilities, behind `LLM_API_KEY` and without CORS for other sites, so a web page can't use it.
- Host networking: the app sees your browser as `127.0.0.1` (no password from this computer). With
  `HOST=0.0.0.0`, other devices need `UI_PASSWORD`. A reverse proxy on this computer (e.g. `tailscale serve
  --bg 4317` for HTTPS, which makes the web app installable on a phone) is recognised by its forwarding headers:
  those requests need `UI_PASSWORD` too; add the proxy's name to `ALLOWED_HOSTS`.
- Ready-made images: `ghcr.io/m-bonanno/job-radar` (see `docker-compose.image.yml`).
- Logs: `docker compose logs -f app` (rotated, 3 × 10 MB). Times are in `TZ` (default Europe/Rome).
- Another OpenAI-compatible server (Ollama, LM Studio): `PROFILE=none`, `LLM_BASE_URL`, `LLM_MODEL` and, if it
  wants a token, `LLM_API_KEY`.

### Architecture

```
sources (Jooble API, freehire API, LinkedIn public pages if enabled, jobs added by hand)
        │  polled, deduplicated
        ▼
   SQLite database ──► rule filters (zones, words to avoid)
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
- Web UI: React + Vite, live updates over Server-Sent Events.
- `shared/` holds the types and rules both apps use (labels, thresholds, pay estimates).

### Autobus ("Come arrivare")

Each job's details can show how to get there from home by bus and back.

**Any city (GTFS).** Most transport companies publish their timetables as a GTFS feed (a zip of CSV files; the
[Mobility Database](https://mobilitydatabase.org) lists them). Download it and run
`npm run transit:import -- --gtfs <feed.zip>` (Docker: put it in `data/` and run
`docker compose run --rm app npm run transit:import -- --gtfs data/<feed.zip>`). Stops come with their positions;
the kinds of day the app asks about (school or holiday weekday, Saturday, Sunday) are matched to real dates of
the feed. Check the feed's licence before using it.

**Perugia (PDF).** Without a GTFS feed, the importer reads Busitalia's timetable PDFs:

1. Put the timetable PDFs in `data/transit/` (`01_Urbano_PG_Inv.pdf`, `20261109-gimo-orari.pdf`) and run
   `npm run transit:import` (Docker: `docker compose run --rm app npm run transit:import`). It reads the tables from
   the PDFs' word positions (`pdftotext -bbox`), then places every stop (OpenStreetMap stops by name, the local LLM
   for doubtful names, Nominatim, or between the neighbouring stops), checking each choice against the bus times.
   `data/transit/stop-overrides.json` (`{ "STOP NAME": [lat, lon] }`) fixes a stop by hand.
2. The server routes with a Connection Scan over the trips of the chosen day (up to 2 changes, walking up to 1.2 km
   to and from stops and 400 m between them).
3. The workplace is the address typed on the job, else the company on OpenStreetMap, else an address written in
   the posting (only when found word for word), else the town centre.

### Without Docker

1. Node 24 and `poppler-utils` (`pdftotext`); `npm install`.
2. `cp .env.example .env` and fill in the keys.
3. A local LLM server, e.g. llama.cpp:
   `llama-server -m <model>.gguf --host 127.0.0.1 --port 8080 -ngl 99 -c 8192 --jinja --api-key <LLM_API_KEY>`.
4. `npm run build` (web UI), then `npm start` and open http://127.0.0.1:4317.

Development: `npm run dev:server` and `npm run dev:web` (Vite on :5173, proxies `/api`). `npm run demo` opens the
app with invented data on :4320 (no sources, Telegram or maps); `scripts/screenshots.sh` takes the README images
from it. The systemd units in
`deploy/` are no longer maintained.

### Development

- `npm run typecheck` (both workspaces) and `npm test` (Node's test runner) before committing.
- `npm run eval` scores 30 invented postings with the real prompt and model and compares the results with
  `apps/server/eval/baseline.json`: run it before changing the scoring prompt, the rules or the model.
- Commits follow [Conventional Commits](https://www.conventionalcommits.org/), checked by commitlint; subject in
  lower case, header ≤ 100 chars.
- CI runs typecheck, tests, the web build, a Docker build and a start of the image from empty folders. Every push
  to `main` runs the same, then semantic-release creates the next `vX.Y.Z` tag and GitHub release and publishes
  the Docker image. The app shows the latest tag as its version.

Adding a source: see [apps/server/src/sources/README.md](apps/server/src/sources/README.md).

### Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md); vulnerabilities go through [SECURITY.md](SECURITY.md).

### License

[MIT](LICENSE). Map data © OpenStreetMap contributors (ODbL); Wikipedia text CC BY-SA; the Qwen3.5 models are
Apache-2.0; llama.cpp is MIT.
