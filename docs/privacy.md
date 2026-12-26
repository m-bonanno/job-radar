# Privacy

Job Radar runs on your own computer. There is no telemetry, and nothing reaches the people who wrote it. This page
lists **every** request that leaves the computer; a change that adds one updates it in the same pull request.

**What stays here**: the CV, the photo, the pay of your jobs, the home's coordinates, your ratings, notes and letters. Distances and trips
are worked out on this computer. Only two things, both off until you turn them on, change this: [an AI on the
internet](#an-ai-on-the-internet) and [Telegram](#telegram).

**The project's page and its demo** are plain files on GitHub Pages: no cookies, no statistics. GitHub sees the visit, as
any website does; what you do in the demo stays in your browser.

## What leaves your computer

| Who | What they receive | When |
|---|---|---|
| **The job sources**: Jooble, freehire, Adzuna; LinkedIn and ClicLavoro Veneto if turned on | The jobs and towns you look for (ClicLavoro Veneto: the jobs and the province), then which posting to read whole | At each search |
| **freehire, Adzuna, ClicLavoro Veneto** again | Which of their postings to check: its number or, for Adzuna, its title and the town you search | Once a day, to see whether the postings in «Da vedere» and «Salvati» are still open (Adzuna: only the saved ones, at most 10 a day) |
| **A posting's own page** | A visit that says it is Job Radar | Once, for a score of 50 or more, to find the workplace's address; or when you add a posting by its link |
| **OpenStreetMap** (Nominatim; Overpass on overpass-api.de or overpass.kumi.systems) | The home address, once (if the map doesn't find it, again at each start). Names of companies, towns, districts and bus stops, workplace addresses, and that of an interview held elsewhere. `NOMINATIM_EMAIL`, if you set it | When you save the address, when you open Profilo → Dove, as postings arrive, and when «Preparati al colloquio» works out the trip. `NOMINATIM_ENABLED=false` turns it off |
| **The employer's website** and **Wikipedia** | A visit; the company's name | To say who the employer is, again every 30 days |
| **Brave Search**, only with its key | The company's name and the posting's town | For the postings that fit |
| **Mobility Database** | Nothing about you: its whole list comes here, and the area is picked on this computer | Only if you use «Autobus», then once a week |
| **GitHub** | This copy's version | Once a day, to know about a new version (`UPDATE_CHECK=false` turns it off), and when you press «Controlla adesso» or «Aggiorna ora» |
| **Hugging Face**, or **Ollama's library** | Nothing about you | When you download an AI model |
| **Microsoft** | Nothing about you | On Windows, if the installer finds WebView2 missing |
| **Telegram** | [What you choose](#telegram) | Once a bot is set |
| **Anthropic** or **DeepSeek** | [What the AI reads](#an-ai-on-the-internet) | Only for a profile that chose it |

Like any website, each of them sees the computer's internet address.

- **Never opened**: a posting's link to Jooble, LinkedIn, freehire or Adzuna, not even one you add by hand. The
  last two count a click for the employer.
- **Opened by your browser, only when you click**: the postings, Google Maps (which gets home and destination),
  Google Calendar (the interview: posting, company, day, time, and the place or the call's link), the call itself,
  OpenStreetMap, a Google search for a company's reviews (Google gets the company's name), the release notes, GitHub
  Sponsors and Ko-fi, Ollama's site, the pages where a key is made, a new issue on GitHub (with only the version and
  the system filled in).
- **Run by hand by whoever develops Job Radar**: `npm run albo:update` downloads the ministry's list of agencies,
  and `npm run averages:update` Eurostat's prices and average pay: the app itself never asks Eurostat.

### An AI on the internet

Off by default. A profile can choose Claude (Anthropic) or DeepSeek in Profilo → AI e voti, after a warning, with
its own key or the household's.

- **What goes to that company**: everything the AI reads for that profile. The CV word for word, so also the address,
  the phone number and the birth date if they are written in it (when no uploaded one has text, «Il tuo CV» without its
  contacts); the profile (name, jobs, area, places, hours, travel, «Cosa hai», notes, languages, and the age range and
  NASpI if given); the ratings and their summary; the postings and their own page, with what is known of the employer
  and the km from home.
- **What never goes**: the address and the coordinates given in Profilo → Dove, and anything of the other profiles.
- **DeepSeek is a Chinese company with servers in China.** In January 2025 Italy's data protection authority
  ordered it to stop processing the data of people in Italy. The app says so before you choose it.
- **The key** is checked once with its company, kept sealed on this computer and never shown again. For DeepSeek,
  Job Radar also asks how much credit is left on it.
- **Going back** to the AI on this computer deletes the profile's key. What the company already received is kept as
  its own terms say.

### Telegram

Telegram's servers can read the messages: they are not encrypted end to end.

- **«Messaggi essenziali»**, on for new profiles, sends of a posting only title, company, place, pay, score and link.
- **Full messages** add the distance, the bus times and the AI's reasons, which can mention the name and what is in
  the CV.
- **The reminders of an interview** whose day you wrote leave by themselves: the posting, the profile's name when there
  is more than one, the day and time, the place or the call's link, what to bring. Never the home address; with
  «Messaggi essenziali», nothing of what you have. Whoever reads that chat reads them.
- **The reminder of an application without an answer** and **Monday's summary** leave by themselves too: which posting
  and how long ago; how many postings, applications and interviews, with the profile's name when there is more than one.
- **«Preparati al colloquio» → «Manda su Telegram»**, only when pressed, sends that sheet: the posting, the day and
  time, a map link from home to the interview or the call's link, what to bring, the questions with their notes from
  the CV.
- **What Job Radar reads there**: the buttons you press (the day and time of an interview too, if you choose them
  there), /start and /stop, whose answer names the profile. Any other message is neither answered nor kept. Every 15
  minutes it also asks Telegram whether the bot still reaches its chats.

### On a phone, and between people at home

- On the home Wi-Fi (`HOST=0.0.0.0`) the page is plain HTTP: others on the same network can read it, password
  included. Through [Tailscale](install.md#from-a-phone) it is encrypted and reaches only your devices.
- With sign-in at home each person sees only their own profiles. Whoever manages Job Radar sees the others by name
  only, plus the «Posizione sbagliata?» reports they send, with the posting and the workplace, and a few numbers in
  Stato.

## Retention and deletion

- **Postings** are deleted after 90 days, except saved ones and applications. What was found about their employers
  and places goes with them.
- **Ratings** leave a short copy, so the AI can learn after the posting is gone: only the profile's newest 400.
- **Telegram messages** stay in the chat until you delete them.

**Deleting a profile** (Profilo → Chi sei → Elimina il profilo) removes at once its scores, ratings, what the AI
learned, applications, notes, letters, the photo and the CV made here, from the database and from every copy in
`data/backups/`. Its settings and the uploaded CVs wait 30 days in `private/.deleted/`, in case it was a mistake:
delete that folder to remove them now. Copies you made elsewhere are yours to delete, and so are
`data/job-radar-damaged-<when>.db` and the `-wal` file beside it, the broken database the desktop app sets aside when it
puts a copy back.

**The photo** is a small square in the database, without the hidden data of the file it came from. Only who can open
the profile sees it, and, on the computer where Job Radar runs, whoever opens «Chi sei?». No AI, site or Telegram
gets it. One you change or remove stays in the copies of the database until newer ones take their place (the last 7
days, the last 3 updates).

**The pay** written in «La mia carriera» is in the database, for whoever can open the profile, and leaves it with the
profile. It goes in no CV, letter or CSV, and no AI on the internet, site or Telegram gets it. «Fatti raccontare la
crescita dall'AI» asks only an AI on this computer or in your home network, even for a profile that uses one on the
internet: it gets percentages, months and the Italian average, with no name and no pay of yours, and its answer isn't kept.

Every term, table by table: [Data model → Retention](data-model.md#retention).

## Intended use and responsibility

Job Radar is a **personal tool for job seekers**. It is not for selecting candidates, and must not be used for
that.

If you install it for someone else, do it with their consent, show them what their profile contains, and delete it
when they ask. Whoever uses it for work (agencies, career advisers, job centres) handles other people's data and
must comply with the GDPR as data controller.

The software comes as is, without warranty ([LICENSE](../LICENSE)). Whoever turns a source on is responsible for
respecting its terms: LinkedIn's don't allow reading its pages automatically.
