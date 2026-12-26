# Transit: «Come arrivare»

Each job's details can show how to get there from home by bus and back, computed on this computer: the home's
position never leaves it. What the user sees is in the [User guide](user-guide.md#come-arrivare-the-trip-to-work);
this page is how it works. Code: [`apps/server/src/transit/`](../apps/server/src/transit) and
[`workplace.ts`](../apps/server/src/workplace.ts).

## Timetables

Without timetables «Come arrivare» is hidden; distances still work. The timetables live in `data/transit/`
(`timetable.json` with the trips, `stops.json` with the stops' positions); the app loads them and loads them again
when the files change (`transit/timetable.ts`).

**Any area, from Impostazioni → «Autobus»** (#111, `transit/feeds.ts`, `transit/feedImport.ts`). «Cerca gli orari
della zona» downloads the [Mobility Database](https://mobilitydatabase.org)'s catalogue (one CSV of every public
transport feed it knows, by MobilityData, CC0; no account or key) and keeps, here, the GTFS feeds whose area covers
a profile's home (widened by 3 km), the smallest areas first: the home's position never leaves the computer. A feed
whose area is wider than 600 km across is a country's trains and coaches, or a company abroad with a few trips
reaching here (coach tours, night trains): those are listed only from the home's country, the country of the
smallest local feed covering it (Italy when there is none). Some towns' buses aren't in the catalogue at all (in
December 2026 Bergamo's weren't), and the page says so. Only
feeds the Mobility Database keeps a copy of, needing no key, are listed, with their company, area and licence
(most Italian feeds give none in the catalogue: it is on the company's site). Up to 5 can be chosen (a town's buses,
the suburban ones, the trains): they are downloaded from `files.mobilitydatabase.org` only (at most 400 MB each,
kept in `data/transit/feeds/`), read row by row straight from the zip, keeping the stops within 40 km of a home and
the trips that stop at two of them, and saved as one network (stops with the same name within 100 m are one stop,
so one can change between feeds; further apart, the walk between them is counted). The import runs in the
background, with its progress behind the status icon in the header, in Stato and in Impostazioni; if it fails, the
timetable in use stays (one that can't be downloaded doesn't stop the others). Impostazioni says until when all of it
is valid (the first of the feeds to end), and «Come arrivare» says so when it finds no bus after that day. Every 6
hours the app checks: once a week the chosen feeds are asked for again (with their ETag: only a newer version is
downloaded; one that didn't answer, the next day) and read again, so the kinds of day follow the calendar; when a home
moves (or a new profile gets one), and the day after a line ends, they are read again from the files kept here. «Aggiorna gli orari» does it at once; «Togli gli orari» (asked first) deletes the files and the timetable made from them.
A timetable imported by hand (below) is never touched by the weekly check; choosing feeds replaces it, and the page
says so first.

**Any city (GTFS), by hand.** Most transport companies publish their timetables as a GTFS feed (a zip of CSV
files). For one the catalogue doesn't have, download it and run
`npm run transit:import -- --gtfs <feed.zip>` (Docker: put it in `data/` and run
`docker compose run --rm app npm run transit:import -- --gtfs data/<feed.zip>`). Stops come with their positions;
the kinds of day the app asks about (school or holiday weekday, Saturday, Sunday) are matched to real dates of the
feed, from today to its end, then back from today when a kind has no date left: a trip runs on that kind of day when
its service runs on that date (`transit/gtfs.ts`). Monday to Saturday are of one usual week, not one with a local
holiday or a new timetable halfway: one of the next two (so a new timetable may show up to two weeks early, three
around Christmas); the one under way when a break puts them further off; the last one before the break when the feed
ends with it. School days asked in summer, with no such week in the feed, are the days that run now. An interview's
date takes only the trips running by then: when some aren't, and no way is found, the page says that day's timetable
may be another. Some feeds may still lose their weekday buses for a week: one with a service for each date, around a
local holiday or Easter Monday; one with Saturday's or Sunday's service on 30 December, on the days without
school; one whose last usual week has a local holiday. Each line's vehicle comes from its `route_type` (bus, train,
tram, metro, funicular, cable car, ferry) and its company from `agency.txt`: «Come arrivare» shows a train as a train,
with whose timetable it is. A line given as «every N minutes» (`frequencies.txt`)
gets a trip for each of its runs; a stop with no time, an estimate, by how far along it is between the two timed
around it. Where nobody gets on, or off (`pickup_type`, `drop_off_type`), the router doesn't; rides to book by phone
are left out. Check the feed's licence before using it.

**Perugia (PDF).** Without a GTFS feed, the importer reads Busitalia's timetable PDFs:

1. Put the timetable PDFs in `data/transit/` (`01_Urbano_PG_Inv.pdf`, `20261109-gimo-orari.pdf`) and run
   `npm run transit:import` (Docker: `docker compose run --rm app npm run transit:import`). It reads the tables from
   the PDFs' word positions (`pdftotext -bbox`, `transit/parse.ts`) and prints a summary to check against the PDFs
   (`--show <line>` prints every trip of a line, `--no-stops` keeps the stop positions as they are).
2. It places every stop (`transit/stops.ts`), checking each choice against the bus times, in this order:
   `data/transit/stop-overrides.json` (`{ "STOP NAME": [lat, lon] }`, written by hand: always wins); an
   OpenStreetMap bus stop with a matching name (abbreviations expanded, `transit/names.ts`; two far-apart stops with
   the same name are told apart by the neighbouring stops of the same trips); the local LLM choosing among OSM bus
   stops with similar names; Nominatim on the spelled-out name; else a point between the neighbouring stops.
   Only stop names and the area's bus stops are sent out.

The PDFs and everything derived from them stay in `data/` (git-ignored).

## Routing

The server routes with a round-based Connection Scan over the trips of the chosen day (`transit/router.ts`):

- up to 2 changes (round *k* allows *k* buses);
- walking up to 1.2 km to and from stops and 400 m between stops to change (straight line × 1.3, at 4.5 km/h);
- every boarding leaves 2 minutes to be at the stop;
- "arrive by" runs the same scan backwards in time;
- the times shown are read again from the trips themselves: the timetable's, but for the estimates above;
- walking all the way (up to 2 km) is offered too, and recommended when it beats the buses: near home, a bus trip
  may otherwise go through the centre and back.

The day and the working hours default to the profile's (`commute`: weekdays and weekend, full and part time). In
the background, scored matches from 50 get their door-to-door minutes with those hours (`matches.bus_minutes`,
`bus_walk`), shown on the card. A profile with no AI at all (#225, #230) scores nothing, so its unscored postings
get them instead: those still in «Da vedere» (found in the last 21 days) and the saved or applied ones, nearest
first (`unscoredWorkplaces`), at the same pace. «Più vicini prima» sorts by distance.

## Where the work is

`resolveWorkplace` (`workplace.ts`) takes the most reliable place it can find:

1. **manual**: an address the user typed on the job, kept only when the map places it in the town it names, or in
   the posting's when it names none, its floor and staircase left out (`geocodeManual`, also for an interview held
   elsewhere);
2. **company**: the company on OpenStreetMap, when it has one place in the town (not a chain's branches, and not
   staffing agencies: their office isn't the workplace). Only an office in the town the posting names counts: the
   map's address details name that town, or it is within 6 km of its centre. «Gabetti, Perugia» also finds an office
   in Todi, in the province of Perugia, which is not the workplace (#232). Offices named like the employer over 1 km
   apart («Gabetti Todi», «Gabetti Perugia Centro») are a network: no one place, so «circa … fino al centro»
   (`pickInTown` in `company.ts`). Changing this bumps `LOOKUP_VERSION`, so stored lookups are done again in the
   background, after those of the postings never looked up;
3. **posting**: an address written in the posting (its text, and the original page unless it is LinkedIn), picked
   by the AI the profile chose but kept only when it appears word for word in the text;
4. **site**: the address the employer's own website writes, for an employer the map doesn't know (#110). Its home
   page, read once already for «Azienda», is searched for a street address with house number, postcode and town
   (`siteAddresses` in `site.ts`, no AI: copied as written, the footer included), an operating site or shop before
   the legal seat. The first the map places within 25 km of the job's town is kept on the employer
   (`companies.site_*`), and the map is asked again only when the website says otherwise (`site_checked`). For a job
   that names only its province, as with an address in the posting, it can be anywhere there, in the town it writes. Not for a
   chain the map knows (its site names the head office) nor a staffing agency. A website read before addresses were
   looked for is read again once for them;
5. **branch**: the employer's shop on OpenStreetMap nearest the district or village of the area the posting names
   (within 2.5 km), for a chain or a business the map doesn't place in the town. The places a posting may name are the
   districts within 8 km of the profile's town and the villages and towns of its radius, and, for a job in another
   town, the districts and villages within 4 km of that town's centre (`placesNear` in `areas.ts`, #110), which win
   over a place of the profile's town named the same. Those are asked of Overpass once per town (one query a pass of
   the background loop, before its other lookups; cached 90 days); only the town's centre goes out;
6. **area**: the centre of that district or village, else the centre of the job's town (approximate: «circa»).

A posting that names only the town gets «circa» the distance and the bus to its centre: for another town, and for
the home's own town when home is 3 km or more from its centre (an outlying village). The card then says «circa 6 km in
linea d'aria fino al centro» (the town is written just before it; «… fino al centro di Borgo» for a district the
posting names), and Telegram «… da casa al centro» (`homeDistanceText`). Original pages are read once, saying who we are, and
never from LinkedIn, Jooble, freehire, Adzuna or ClicLavoro Veneto (`notRead` in `workplace.ts`; the last one's pages are read by
its source, and name no address). Only workplace addresses, company names, place names
and the job's own URL go out; the home position never does ([Privacy](privacy.md)).

The workplace loop (`startWorkplaces`) looks up one match every 20 s when the AI is not busy; background map
lookups go at most one every 15 s (`geo.ts`). The posting's address (3.) is one question per text, and none when it has
no street word. An AI on the internet is paid by the question (`readAddress`): in the background it reads only the good
postings still to see, saved or applied, after the employers never looked up, and nothing while the map is off;
«Come arrivare» asks it about any other. For a profile with no AI
at all (`withoutAi`, #230), or while its AI on the internet can't answer (its key, its monthly limit), nobody is asked:
`posting_checked_at` stays unset, and a lookup made then doesn't count as tried, so the address is read later. Nor does
one made on an excerpt, once its whole text is there. The rest is the same: the employer on the map (checked once when no score did it yet: scoring is what gives the posting
its `company_key` otherwise), the address on its website, the branch near the place the posting names, the town's centre. Every profile's scored
matches come first, then those unscored postings: they can be hundreds, each looked up once, and never hold up the
other profiles; while one waits for its lookup, or a scored one for an AI on the internet, its card has the bus time
from what is stored (the town's centre, «circa»). In the same pass it works out the card's «🚌 N min» again where what it depends on changed (`bus_key`): only the way to work, a pause between rows so the server keeps answering, and
the cards that changed sent to the pages together (more than 10: the list is loaded again). The date counts only
when a line runs out (some run only until a day), not at every midnight.

## When a place is wrong

Wrong workplaces, km and bus times are measured and collected (#110, `placeReports.ts`):

- **Stato → «Per chi segnala problemi: distanze e posizioni»** (admins, closed until opened) counts the scored postings from 50 that aren't hidden or expired (the ones the
  loop places; for a profile with no AI at all, its unscored postings too), per profile, as their cards show them: no km (none stored, or hidden by `showDistance`), «circa», by
  workplace source (`manual`, `company`, `posting`, `site`, `branch`, the named `place`, only the `town`), and bus times
  missing, slower than walking the straight line (× 1.3 at 4.5 km/h) or over an hour; with how the home's point was
  placed (`home.pinned`, `home.precision`). «Solo il paese» is split by why (`townWhy`, from what is stored): the
  employer not named or a staffing agency, a company the AI read as publishing for a client it doesn't name
  (`employerOf`: the company check gave it no key, so there is nothing to look up), an employer not looked up on the
  map yet, looked up and not found, or found
  far from the posting's area; then, overlapping, the text the AI hasn't read for an address yet, and the job sources
  of those postings. «Copia i numeri» gives the numbers alone, in English, for the issue.
- **«Posizione sbagliata?»** (under «Come arrivare» in the open posting) stores a `place_reports` row with what the card showed:
  the workplace (`workplaceOf`, from what is stored: no lookup, nothing written) and its lookup version, the stored
  km and minutes, how home was placed. The right address, if given, is saved as the job's workplace by its own
  call, after the report. Each case is meant to be grouped by cause and fixed with a test on invented places.

The first numbers (Dec 2026, one profile, about 150 postings) showed why most cards say only «circa … fino al
centro», and that it is mostly the postings, not a bug: three in four come from staffing agencies or job sites that
don't name the employer (their office isn't the workplace, so the town is all there is); most of the businesses that
are named aren't on OpenStreetMap under that name (small firms, consultancies) or are chains with several shops in the
town; and no posting text had a street address, three in four being only the beginning of the posting from sources
whose pages are never read (`neverRead`).
