# Privacy

Job Radar runs on your own computer. There is no telemetry: the CV never leaves the computer (unless a profile
chooses an AI on the internet, below), and nothing reaches the people who wrote the program. This page lists **every** outbound request; a change that adds one updates this
page in the same pull request.

## What leaves your computer

- **The CV** goes only to the local AI, unless the profile chose an AI on the internet (next point); so does the CV
  made in «Il tuo CV» when it is filled from the PDF or ordered for a posting. Its PDF is made by the browser. `private/` (CVs) and `data/` (the database, with the profiles, the home's
  coordinates, the text read from the CVs and the CV made in «Il tuo CV») stay on the computer and never go into git. Profiles have random ids:
  a person's name is not in the app's addresses, logs, folder or file names. Profile files of older releases
  (`private/profiles/`) move into the database at the first start after the update, and wait 30 days in
  `private/.imported/` before they are deleted.
- **Your ratings** («Ti piace?», the reasons and notes, the postings hidden) and the summary the AI writes from them
  stay in the database on the computer and go only to the profile's AI (and the rated postings to the comparing model,
  also on this computer, even for a profile whose AI is on the internet). They are never sent to Telegram (nor is the
  note on a card saying what they did to its score; a score they moved goes as it is), are in the database copies and
  in the CSV export (stars and why), and are deleted with the profile.
- **An AI on the internet** (optional, per profile, off by default): «Quale AI usa» in Profilo → AI e voti can send a
  profile's AI work to **Anthropic (Claude)** or to **DeepSeek** (a Chinese company, with servers in China: in
  January 2025 Italy's data protection authority, the Garante, ordered it to stop processing the data of people in
  Italy, and the warning says so) instead of the local AI, after a warning, with the person's own API key, or for
  Claude the household's: one an admin set in Impostazioni → «AI su internet» and lets that profile use.
  Then everything that AI reads for that profile goes to that company: the CV text, the profile (name, area, the places
  it accepts, hours, shifts, travel, notes, languages, the age range and NASpI if given), the ratings and their
  summary, and the postings with what is known of their employer and how far they are from home in km. The home's
  address and coordinates never go. Other
  profiles, and work that is no profile's (the details of older postings, refreshing the companies), stay on the
  local AI. A key is checked once with its company's model list, kept sealed in the database (AES-256-GCM, by a key
  file in `private/` that is not in the database or its copies) and never sent back to the browser; going back to the
  local AI deletes the profile's own key. Setting a household key (one for Anthropic, one for DeepSeek) sends nothing
  about any profile: only the profiles that choose it send their work, to that key's company. Removing it, or taking a profile's leave away, puts the profiles that used it back
  on the local AI, and so does giving a profile to another person or removing its person. Each company's own terms
  say how long it keeps what it receives. Each call is counted with its estimated cost in Profilo and Stato (where admins see every profile's),
  and that count is what a monthly limit (set in Profilo for one's own key, by an admin for the household's) is
  checked against: Anthropic is asked nothing about spending. For a DeepSeek key Job Radar also asks DeepSeek, with
  the same key, for the **credit left** on it (`GET /user/balance`: nothing about any profile is sent), at most once
  every 15 minutes while Profilo, Impostazioni or Stato show it and once an hour in the background; the answer is
  kept only in memory.
- **The home address** is looked up **once** on OpenStreetMap (Nominatim) when you enter it, to find its position;
  after that the address and its coordinates stay in the profile on the computer (and in its copies, `data/backups`),
  nothing more is sent, and distances and routes are computed here. Saving the profile again with the same address
  sends nothing; an address the lookup couldn't place is tried again only when Job Radar starts. A point placed
  by hand («Correggi il punto di casa»: the device's position or pasted coordinates; or the coordinates pasted in the
  «Casa» step of «Primi passi», where the address is optional) goes from the browser to this computer only, and
  replaces the lookup's point without a new lookup; an address given with it isn't looked up either. A route's «Apri
  in Google Maps» button opens Google Maps in the browser with home and destination: only if you press it.
- **«Posizione sbagliata?» reports** stay in the database on the computer: what is wrong, the right address and the
  note if given, copies of the posting's title, company and town and of the workplace, km and bus time used, and how
  the home was placed (never where). They are for whoever manages Job Radar (Stato), with sign-in at home too, and
  the form says so. The right address is looked up on OpenStreetMap like any address typed on a job. In Stato,
  «Punto usato sulla mappa» opens OpenStreetMap in the browser at that workplace's position, only if you press it;
  «Copia i numeri» copies counts only, without names or places.
- **OpenStreetMap** (Nominatim; Overpass on overpass-api.de, with overpass.kumi.systems as a fallback) receives
  company names, workplace addresses, names of towns, districts and bus stops (a chain's shop is searched by its
  name within a small box around the district a posting names). Background lookups are at most one every 15
  seconds, as its [policy](https://operations.osmfoundation.org/policies/nominatim/) asks, and the ones you wait for
  (the home address, «Come arrivare», an address typed on a job) at most one a second; `NOMINATIM_ENABLED=false`
  turns them off. `NOMINATIM_EMAIL` is an optional contact sent with them. For a profile with no AI at all, the
  background lookups are made for its unscored postings (to see, saved or applied) instead of the scored ones: the
  same kinds of request, at the same pace.
- **The Mobility Database** (`files.mobilitydatabase.org`, by MobilityData): only when Impostazioni → «Autobus» is
  used. «Cerca gli orari della zona» downloads its whole catalogue of transport timetables and filters it on this
  computer, so the home's position isn't sent; the chosen timetables are downloaded from its copies, and asked for
  again once a week (only a newer version is downloaded). Nothing else goes: no names, places or searches, only
  the project's User-Agent.
- **The sources** (Jooble, freehire, Adzuna, and LinkedIn and ClicLavoro Veneto when on) receive the searches: jobs
  and towns (ClicLavoro Veneto: jobs and the province). freehire
  is also asked, at most once a day, whether each of its postings still in «Da vedere» or «Salvati» is still open:
  only the posting's id goes, saying who we are. Adzuna is asked, at most once a day and 10 times a day in all,
  whether it still lists each of its postings in «Salvati»: a search by the posting's title (as Adzuna wrote it),
  where the profile searches, like the searches themselves.
- **Posting pages**: for postings scoring 50 or more, the original page is read once, saying who we are, to find
  the workplace's address. ClicLavoro Veneto's offer pages are read by the source itself: once for the description,
  then once a day while the offer is in «Da vedere» or «Salvati», to see whether it closed (only its number goes).
  Never Jooble's or LinkedIn's pages, nor freehire's and Adzuna's links (they count clicks
  for the employers: a program would count fake ones).
- **Wikipedia** and, with the key, **Brave Search** receive company names (Brave also the posting's town, unless
  the job is remote); Brave's results are never stored, only the summary (when the AI can't sum them up, they
  wait in memory for a day at most). The company's website, when the posting names it, is read once (and
  once more, for its address, if it was read before Job Radar looked for one): the address it writes may then be
  looked up on OpenStreetMap, like any workplace address. A posting
  added with a link is read from that link. For a profile with no AI at all, Wikipedia and the website are asked
  about the employers of its unscored postings when the background loop places them (never Brave: it is only for
  the postings that fit).
- **The web page on a phone** (optional): with `HOST=0.0.0.0` it travels over the Wi-Fi as plain HTTP, password
  and postings included; through Tailscale serve it is encrypted and reaches only your devices (see
  [Install → From a phone](install.md#from-a-phone)).
- **Signing in at home** (`AUTH_MODE=household`) sends nothing outside: the names, the PINs' hashes and the
  sessions' hashes stay in the database. The household's password and the PIN go from the browser to this computer
  only when signing in (over the Wi-Fi as plain HTTP with `HOST=0.0.0.0`, like the rest of the page). Inside the
  home, each person sees only their own profiles: whoever manages Job Radar sees the others' profiles by name only,
  in «Persone», not their postings, CV or ratings; only the «Posizione sbagliata?» reports people send them, and
  Stato's counts of distances (numbers only).
- **Hugging Face** receives only the AI model downloads (the comparing model of «Confronto tra annunci» included).
  With Ollama as the AI, Ollama downloads them from its own library (ollama.com) when you press «Scarica»; the app
  talks only to Ollama. Ollama's cloud models, which run on ollama.com, are never listed or used: the CV would leave
  the computer. While Ollama doesn't answer, Modello AI links its download page: your browser opens it only when you
  click, without saying where it came from.
- **GitHub** is asked once a day (6 hours later when it didn't answer), and when «Controlla adesso» is pressed (at
  most once a minute), for the number and date of Job Radar's
  latest release, saying who we are (the
  project User-Agent, with this copy's version): nothing about you, your profiles or your postings goes, though
  GitHub sees the computer's internet address, as for any page. Stato → «Aggiornamenti» says whether a newer version
  is out, and its «Cosa cambia» link opens the release notes in the browser only when you press it (the desktop
  app's «Aggiorna ora»: below). `UPDATE_CHECK=false` turns the check off.
- **«Sostieni Job Radar»** in Stato links GitHub Sponsors and Ko-fi: your browser opens them only when you click,
  without saying where it came from. Job Radar itself sends nothing to them.
- **When the desktop app can't start**, its message may offer «Scarica la versione precedente» (the release page on
  GitHub) and «Segnala il problema» (a new issue on GitHub, with only the version and the system filled in): the
  browser opens them only when you press them, and what you paste there is up to you.
- **The ministry's Albo informatico** is read only by `npm run albo:update`, run by hand to refresh the list of
  authorised agencies: the app itself never contacts it, and nothing about you is sent.
- **Telegram** (optional): messages go through Telegram's servers, which don't encrypt them end to end. With
  **Messaggi essenziali** (on by default for new profiles) only title, company, place, pay (from the posting or
  estimated from the national agreement), score and link are sent, never the distance from home or the bus times;
  full messages add those and the reasons written by the AI, which mention the name and the experience in the CV.
  The technical warnings («Avvisi tecnici») say which source or service isn't working, nothing about the person.
  «Preparati al colloquio» → «Manda su Telegram» (only when pressed) sends that sheet: the posting, the day and time
  written, a map link from the home address (or the coordinates given in its place) to the workplace, what to bring
  and the questions with their notes from the CV.
  When a bot token is saved, Job Radar asks Telegram who the bot is (`getMe`, with that token alone): a token
  Telegram turns down isn't saved, and Impostazioni names the bot. Every 15 minutes it asks again, and then also
  whether the bot still reaches each chat in use (`getChat` with each chat's id, which Telegram already knows: the
  channel, the profiles' own chats and the one for «Avvisi tecnici»); no message is sent.
  From Telegram, Job Radar reads only button presses (the stars under an alert included: a rating stays on this
  computer, as one given on the page) and, in a private chat with the bot, /start with a link's
  code and /stop: any other message is neither answered nor kept. A link's code is used once and lasts an hour;
  only its hash is kept.

Every page named by a posting (its link, its contact's website, a link added by hand) is fetched through `safeFetch`
(`net.ts`): public addresses only, on standard ports, every redirect checked again, so a posting can't make the
server call the home network, the router or the local AI ([SECURITY.md](../SECURITY.md)). Those pages are
read with the project User-Agent, which names the repository. LinkedIn's and Jooble's pages (LinkedIn's `lnkd.in`
short links too), and freehire's and Adzuna's click-counting links, are never asked anything, not even for a link
added by hand or one that only redirects there: `safeFetch` refuses those hosts before every request. Without any AI,
a link added by hand is the same single read, and only the page's own data is kept; as for any posting, its town may
then be looked up on OpenStreetMap for the distance from home (see above).

**The desktop app** starts the server on the computer and shows the page in its window (links to other sites open in the
browser only when you click them). Its installers download nothing, except on Windows the system's WebView2 when it is
missing (from Microsoft; part of Windows 11 and of an up-to-date Windows 10). It asks something of the internet itself
only when «Aggiorna ora» is pressed (next to the logo, or in Stato): GitHub for the latest release's `latest.json`, then the new version for
this computer from that release, saying nothing about you (GitHub sees the computer's internet address, as for any
page); the download is installed only if it is signed with the project's key. Starting with the computer is an entry on
the computer itself (an autostart file on Linux, the registry's Run key on Windows, a LaunchAgent on macOS).

## Retention and deletion

Postings are deleted after 90 days, except saved ones and applications; so are map lookups and what was found
about an employer no remaining posting names. A rating keeps a short copy of what its card showed (title,
employer, town, roles, pay, distance, score), so the AI can learn from it after the posting is gone: it stays while
its posting does, then only among the profile's newest 400 ratings, and not at all once «Ricomincia da zero»
(Profilo) has made it stop counting (the daily clean-up deletes it). With sign-in at home, a device's session is
deleted 60 days after its last use, and a person removed in «Persone» goes at once with their sessions (their
profiles stay, nobody's). A «Posizione sbagliata?» report stays until it is looked at in Stato, then 90 days.
Messages already sent stay in the Telegram channel until you delete
them. Details: [Data model → Retention](data-model.md#retention).

**Deleting a profile** (Profilo → Chi sei → Elimina il profilo) removes its scores, the AI's reasons, ratings and what the AI
learned from them, applications, notes, letters, the CV made in Job Radar and place reports at once: from the database, from every database copy in `data/backups/` (each one is cleaned, the
other profiles stay) and, with its CVs, from the CV copies. Its JSON and the CVs uploaded for it wait 30 days in
`private/.deleted/` in case it was deleted by mistake (to put it back, move them into `private/profiles/` and
`private/cv/` and restart: it comes back under a new id, its matches don't), then they are deleted. To delete them at once, delete that folder. Copies you made
elsewhere, such as on a USB stick, are yours to delete.

## Intended use and responsibility

Job Radar is a **personal tool for job seekers**: it is not for selecting candidates, and must not be used for that.
If you install it for someone else, do it with their consent and show them what their profile contains; they can
ask at any time to delete it (Profilo → Chi sei → Elimina il profilo). Its matches go at once, from the backups
too; its JSON and CVs wait 30 days in `private/.deleted/` unless you delete that folder (see
[Retention and deletion](#retention-and-deletion)). Whoever uses it for work (agencies, career advisers, job centres)
handles other people's data and must comply with the GDPR as data controller.

The software is provided as is, without warranty (see [LICENSE](../LICENSE)). Whoever turns a source on is
responsible for respecting its terms of use: in particular, LinkedIn's terms don't allow reading its pages
automatically.

## For contributors

- No telemetry, and no third-party call that carries user data. A new outbound request is listed above, in the same
  pull request.
- The CV text goes only to the local LLM, or to the AI on the internet a profile chose (`cloudAi.ts`); the home
  position never leaves the computer.
- No real people's data in the repository (names, addresses, CVs, real postings' details) in code, tests, docs or
  screenshots: use invented data and the demo. `scripts/check-safety.mjs` (pre-commit and CI) refuses `private/`,
  `data/`, `.env`, databases, models, keys and tokens, and on a computer with profiles also their names, address,
  phone and email.
