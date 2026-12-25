# Adding a job source

A source is a module here that exports a `Source` (see `../types.ts`) and is listed in `sources` in
`../pipeline.ts`. What people see about it (name, the attribution its terms ask for, its terms, whether it
needs a key) goes in `SOURCES` in `shared/sources.ts`, which the web UI, «Stato», the health warnings and the
Telegram messages read: a new source needs no change in the UI.

1. **Add the id** to `SourceId` (`shared/types.ts`) and an entry to `SOURCES` (`shared/sources.ts`).
2. **Write `sources/<id>.ts`**:
   - `search(query, profile)` returns `RawJob[]` for one search word around `profile.location.searchWhere`
     within `profile.location.radiusKm`; `searchRemote` only if the source can search remote jobs.
   - Map the source's data in a pure, exported function (`mapXJob`), so it can be tested without the network.
   - Read a web page with `readPage` (`pages.ts`), in a process of its own that a page built to stop the server can't
     get out of: a pure function in `<id>-map.ts`, which opens it with `loadPage` (`net.ts`) and is listed in
     `pageReader.ts`. The HTML inside an API's answer with `stripHtml` (`http.ts`).
   - `enabled()` is false without a key or when switched off in Impostazioni (a stored switch, on by default, that keeps
     the key: see `joobleEnabled` in `settings.ts`); `hasKey()` tells Stato «Manca la chiave» from «Spenta», and
     `unused()` why one switched on searches nothing (`cliclavoro.ts`: no profile lives near). Keys come from
     `settings.ts` (set in Impostazioni) or `.env`.
   - Be polite: `throttle()` between requests, `pollMinutes()` within the free limits, and throw
     `SourcePausedError` when the source says to slow down (429) so the pause is shown and respected.
3. **Respect the source**: official APIs first; identify with `USER_AGENT` from `config.ts`; never bypass a
   bot check or a login; if the terms ask for an attribution, add it to `SOURCES` (cards, footer and Telegram
   show it). Ask for the whole description when the API offers it (set `fullText` on the `RawJob`): the AI
   judges an excerpt worse. If the posting links are click-counting redirects, add their host to `NEVER_READ` in
   `workplace.ts` so the app never opens them, not even from a link added by hand or a redirect (`safeFetch`'s
   `refuse` checks it before every request).
4. **Test the mapping** with a fixture in `test/fixtures/` (invented postings in the documented shape) and a test
   like `test/adzuna.test.ts`.
5. **Document it**: `docs/sources.md` (the table and how it is read), `docs/privacy.md` (what it receives),
   `.env.example` for its keys, CLAUDE.md («Sources etiquette»).
