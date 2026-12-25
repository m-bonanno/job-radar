# Sources

Where the postings come from, how each source is read, and the rules for adding one. The code is in
[`apps/server/src/sources/`](../apps/server/src/sources); what people see about a source (its name, the attribution
its terms ask for) is `SOURCES` in [`shared/sources.ts`](../shared/sources.ts).

| Source | Method | Notes |
|---|---|---|
| [freehire](https://freehire.me) | Public API, no key | On by default. Company career pages and other job sites, LinkedIn included; keyless use is allowed for a tool you run for yourself. Its agent search sends the whole description; its links count clicks by origin (`src=api`, `src=telegram`) and are never opened by the app. Postings it takes from Indeed and Adzuna are skipped; those from every job site too when Impostazioni asks |
| [Jooble](https://jooble.org/api/about) | Official API | Free key (Italian keys work on `it.jooble.org`). Searched every 4 hours: each search covers 3 days. On with a key, unless switched off in Impostazioni (off keeps the key, one in `.env` too) |
| [Adzuna](https://developer.adzuna.com) | Official API | Optional, free keys for personal job search. Searched within its free limits (80 calls a day); a slider in Impostazioni makes it search less often, down to once a day; switched off there, it keeps its keys; its postings carry the link to Adzuna its terms ask for |
| [ClicLavoro Veneto](https://www.cliclavoroveneto.it) | Public pages, no key | **Off by default** (switch in Impostazioni). The Veneto job centres' offers, for profiles living near Veneto; personal, non-commercial reuse citing «Regione del Veneto, www.cliclavoroveneto.it», shown with every posting |
| LinkedIn | Public job search pages | **Off by default.** LinkedIn's terms don't allow automated access; `LINKEDIN_ENABLED=true` turns it on, at your own risk. Logged-out pages only, backs off when asked to slow down |
| Indeed, Subito, Bakeca | Not used | They block automated clients, and we never bypass bot protection |

A posting from any site can still be **added by hand** (Annunci → «Aggiungi»): the link the user gives
is read once (`sources/page.ts` reads a schema.org `JobPosting` when the page has one, else its main text); a site
that refuses automated reads (403) is not worked around and the pasted text is used. LinkedIn (its `lnkd.in` short
links too), Jooble, freehire and Adzuna are never asked anything, not even for a link the user gives or one that only
redirects there (`neverRead` in `workplace.ts`, checked by `safeFetch` before every request, redirects included). A
profile with no AI at all adds a posting from its link only, with the page's data as they are (#229).

## How each source is read

- **freehire.me** (`freehire.ts`, `freehire-map.ts`). Public API ([openapi.yaml](https://freehire.me/openapi.yaml)),
  300 requests a minute per IP, identified with the project User-Agent. `/agent/jobs/search` gives the whole
  description (`/jobs/search` only a ~1000-character preview), so the AI reads the full text and no posting page
  needs to be opened. Its `apply_url` is a click-counting redirect: `src=api` in the app, `src=telegram` in
  messages, and never fetched by the app. It also aggregates LinkedIn, Indeed and Adzuna. LinkedIn's postings come in
  whole through this API, whether the LinkedIn source below is on or off, and no LinkedIn page is opened (#334); their
  places in Italy get their Italian name («Milan» is Milano), which the filters and the merge of doubles compare. The
  searches exclude the other two (`source_exclude`, repeated) and the mapper skips any that slip through: Indeed is
  never used, and Adzuna's terms want its link next to its postings, which only the Adzuna source gives.
  Impostazioni's «Solo annunci dalle pagine delle aziende» (off by default) adds `source_type_exclude=aggregator`, so
  the searches leave out every posting freehire took from another job site (LinkedIn, WhatJobs, Jobleads, Jobgether,
  EURES…): their links often end on the site's home page once the posting is gone there (#255). Without counting
  LinkedIn's, it drops about half of the Italian postings and two thirds of the remote developer ones; postings already
  stored stay. Searched hourly (`POLL_MINUTES`), for the profile's search place and accepted places.
  Search leaves closed postings out, but `GET /jobs/{slug}` answers for them too, with `closed_at` set:
  `expiry.ts` asks it once a day about each posting still in «Da vedere» or «Salvati» (at most 200 an hour, spaced
  like the searches). A 429, a 5xx or no answer stops the run until the next hour; a refusal or an odd answer about
  one posting makes it wait a day while the others go on. A closed posting, or one whose `application_deadline` (in
  the search or that answer) is past, goes to «Scaduti». A 404 is not taken as closed, and a repost still open keeps
  its posting open; one that comes after it closed is a new opening, unless it came through a site that only gathers
  others' postings (below). That answer has the whole description: an open posting stored with only the preview (first
  seen before the agent search, 2 Dec 2026, and no longer in a week's search) takes the whole text from it and is
  scored again, once (`upsertJob`, as when a search brings the whole text). freehire's own `source` of each
  posting is kept (`jobs.via`, from the search and that daily answer): when it is a site that only gathers others' postings (`aggregatorOf` in `shared/sources.ts`: WhatJobs,
  Careerjet…), freehire has no link to the original and its redirect leads there, so the card says «Fonte:
  freehire, da WhatJobs» and that the offer there may read differently or be gone. A posting from LinkedIn says «da
  LinkedIn» without that note: the offer is there.
- **Jooble** (`jooble.ts`). Official API with an Italian key on `it.jooble.org`. Searches are spaced 3-4 s apart: it
  answers 429 to bursts and when the free key's (undocumented) quota is used up. Then: one retry after 30 s, then a
  pause of 2 hours that doubles on each new refusal up to 12; the pause survives restarts and resets after a
  successful search. Every 4 hours (`JOOBLE_POLL_MINUTES`), each search covering the last 3 days.
- **Adzuna** (`adzuna.ts`). Official API, optional: keys in Impostazioni or `.env`. Free limits: 25 calls a minute,
  250 a day, 2500 a month. The monthly one is the tightest (about 80 a day): the interval stretches with the number
  of search words to stay within it, up to a day, and a day's calls are counted in the database (they survive
  restarts); past them, the next run sends the searches left out. Its
  terms ask for a visible link to Adzuna wherever its postings appear: `SOURCES` drives it on cards, the footer and
  Telegram. Its links are click-counting too, never opened by the app. Whether it still lists a saved posting is
  asked through the API instead (#240, `expiry.ts`): once a day per posting in «Salvati», at most 10 calls a day
  (kept out of the searches' share only while something is saved), a search by the exact title (`what_phrase`) where
  the profile searches, with no age limit. Found again (its id, or the same title and company under a new id):
  still listed. Not found while every result is in hand (fewer than a page of 50): «Forse scaduto» on the card, never
  moved to «Scaduti», and the log names it («title» (company)). A full page: nothing concluded (a search that didn't
  narrow, or the posting beyond it).
- **ClicLavoro Veneto** (`cliclavoro.ts`, `cliclavoro-map.ts`). The offers of the Veneto job centres (Centri per
  l'Impiego) from `cpi-lavoratore.cliclavoroveneto.it/cpi/ricercaOfferte`, the plain HTML page the regional portal
  embeds: no login, no bot check, and its `robots.txt` allows everything. Off by default: the switch in Impostazioni
  (or `CLICLAVORO_ENABLED=true`) turns it on, and it searches only while a profile lives near Veneto (with none, its
  row says so). A profile
  searches the provinces with a town within its radius of home (plus 10 km; without the home's position, the
  provinces its places name): `q` the search word, `prov` the province, the first two pages of 12, newest first.
  Every 6 hours at most, 4-6 s between requests, with the project User-Agent. The listing has only the ISTAT
  category (as the title), the town and the day: each offer's page (description, contract, CCNL, RAL, the job
  centre) is read once, through `details`, only for offers that pass the place filters, and never again for a
  workplace (`notRead` in `workplace.ts`). The offers never name the employer, and applying goes through the portal's sign-in
  (SPID). The site keeps closed offers, with «Richiesta chiusa o scaduta» on their page: `expiry.ts` reads the page
  of each offer still in «Da vedere» or «Salvati» once a day (at most 30 an hour), and one that says so goes to
  «Scaduti». A page in another shape, or a 4xx for one offer, concludes nothing (that offer waits a day); a pause,
  a 5xx or no answer stops the run until the next hour. A 403, 429 or 503 pauses it for an hour, doubling up to 12; the pause survives restarts (the
  `cliclavoro:cooldown` setting). Every posting shows «Fonte: Regione del Veneto, www.cliclavoroveneto.it», the
  citation the portal's [legal notes](https://www.cliclavoroveneto.it/note-legali) ask for.
- **LinkedIn** (`linkedin.ts`, `linkedin-map.ts`). Off by default: `LINKEDIN_ENABLED=true` in `.env` turns it on, and
  the switch in Impostazioni overrides it. Public, logged-out pages only, at most hourly (`LINKEDIN_POLL_MINUTES`). When
  LinkedIn pushes back (429, 999, 403, a redirect to the login wall or a challenge page) it stops for 30 minutes,
  doubling on repeated blocks up to 4 hours; the pause survives restarts (the `linkedin:cooldown` setting). The full
  description is fetched for postings that only have a snippet; its pages are never read for a workplace address.
- **Subito, Bakeca, Indeed** actively block automated clients (403, bot checks): never crawled.

A search for the same words, place and radius is sent once per run even when two profiles share it (on freehire and
ClicLavoro Veneto the same towns or provinces too, since that is what they are asked for). Impostazioni →
Fonti degli annunci shows each source's last run, its next search, how often it searches, and how many fitting postings
it brought in the last 7 days; a source that finds nothing several runs in a row is reported in Stato (its format may
have changed).

## Etiquette

- Official APIs first; public pages only when there is no API, read slowly.
- Identify with the project User-Agent (`USER_AGENT` in `config.ts`, with the repository's address).
- Never bypass a bot check, a login or a rate limit. Back off when asked (`SourcePausedError`), and keep the pause
  across restarts.
- Respect the free limits and the terms: attribution where it is asked for, no fetching of click-counting links
  (that would count fake clicks for the employers).
- Don't trigger source polls just to test (`POST /api/poll`): LinkedIn rate-limits quickly, and Jooble answers bursts
  with a pause of hours.

## Sources checked and not used yet

Checked on 3 December 2026 for [#112](https://github.com/m-bonanno/job-radar/issues/112), by reading their terms of
use, `robots.txt`, developer and open-data pages (never their listings). None offers an official API, feed or live
open-data export that a personal tool may use. **Go**: their terms allow it. **Ask the operator**: worth a written
request before any code. **No-go**: their terms or `robots.txt` forbid it, or a bot check stands in the way.

| Source | Verdict | Why |
|---|---|---|
| [ClicLavoro Veneto](https://www.cliclavoroveneto.it/note-legali) | Go, public pages: now a source ([#117](https://github.com/m-bonanno/job-radar/issues/117)) | Its legal notes allow personal, non-commercial reuse citing «Regione del Veneto, www.cliclavoroveneto.it»; `robots.txt` blocks only `/documents/`, and the offers' own host allows everything. HTML only, Veneto only |
| [inPA](https://www.inpa.gov.it) (public-sector competitions) | Ask the operator | Content under CC BY 3.0, but the competitions load from `portale.inpa.gov.it`, whose `robots.txt` disallows everything; no API, RSS or dataset. Ask Funzione Pubblica for a feed or a low-rate permission |
| [SIISL](https://siisl.lavoro.gov.it) (job centres and agencies) | Ask the operator | The widest public source; data exchange exists only for accredited agencies; no terms page, no open data. Ask the Ministry's URP for a read-only feed for job seekers' own tools |
| [EURES](https://eures.europa.eu/eures-legal-notice_en) | Ask the operator | Reuse allowed acknowledging ELA, `robots.txt` allows `/eures/` (crawl delay 10 s), but no public API: machine exchange is for EURES members and partners |
| Lombardia (Vetrina IDO), Toscana Lavoro | Ask the operator | Public search, but the regions' legal notes forbid reuse without written authorisation (Toscana's may not cover its job portal) |
| Synergie, Etjca, Orienta | Ask the operator, low priority | Terms silent rather than permissive; their postings probably reach Jooble, Adzuna or freehire already |
| Randstad, Adecco, Gi Group, Manpower, Umana | No-go | Their terms forbid extracting or reusing the site's content by automated means without written authorisation |
| Openjobmetis | No-go | A bot check (Imperva) answers even its legal page |
| Temporary (Attal Group), Agenzia Piemonte Lavoro | No-go | `robots.txt` disallows every agent (Piemonte allows only the big search engines) |
| MyANPAL / Cliclavoro, regional open data | No-go | MyANPAL is gone and Cliclavoro links to SIISL; the only vacancy dataset on dati.gov.it (Regione Siciliana) has not changed since 2022 |
| Emilia-Romagna, Umbria, Lazio | Not verified | Portals suspended or unreachable on the day; no feed or open data found |

Each «go» gets its own issue before any code: ClicLavoro Veneto is [#117](https://github.com/m-bonanno/job-radar/issues/117). A request to
an operator is the maintainer's to send.

### Jooble's daily limit

Jooble's free key has an undocumented daily limit (about 100 calls is what users report). Job Radar makes one call
per search phrase of each profile at each run, every 4 hours: two profiles with 24 phrases in all make 24 × 6 = 144
calls a day. Past the limit Jooble answers 429 and the source pauses for 2 hours, doubling up to 12 (above): the
postings are not lost, only found later (each search covers 3 days). If that happens often, `JOOBLE_POLL_MINUTES` (in `.env`) spaces the runs, e.g.
360 for every 6 hours (96 calls a day with the same phrases).

## Adding a source

Follow [`apps/server/src/sources/README.md`](../apps/server/src/sources/README.md): the `Source` interface, the
pure mapping function and its fixture test, the `SOURCES` entry, keys in `settings.ts` and `.env.example`. Then
document it here, in [Privacy](privacy.md) (what it receives), and in CLAUDE.md («Sources etiquette»).
