# Contributing

Thanks for helping! Job Radar is a small project: issues and pull requests are welcome, in
English or Italian.

## Before you start

- Read [CLAUDE.md](CLAUDE.md): it has the project's conventions (layout, language, privacy rules,
  commit format) and is short.
- For anything bigger than a fix, open an issue first so we can agree on the approach.

## Ground rules

- **Privacy first.** Nothing personal may leave the user's computer: the CV goes only to the
  local AI, the home position is never sent anywhere. Don't add telemetry or third-party calls
  that carry user data.
- **No scraping behind protections.** Sources must use an official API or public pages read
  politely; never bypass bot checks, logins or rate limits.
- **Generic code.** No names, places or preferences of a specific person in code, prompts or
  defaults: they belong in the profile. Italian text is gender-neutral ("Segretario/a").
- UI text and AI output are in Italian; code, comments and docs in English.

## Development

```bash
npm install                 # also enables the commit-message hook
npm run dev:server          # server on :4317 (needs an LLM server, see README)
npm run dev:web             # UI on :5173
npm run typecheck && npm test
```

The server runs TypeScript directly with Node 24 (type stripping): only erasable syntax (no
enums, namespaces or parameter properties).

## Commits and pull requests

- [Conventional Commits](https://www.conventionalcommits.org/) with a lower-case subject, header
  ≤ 100 characters (`feat: …`, `fix: …`, `docs: …`); the hook checks it.
- CI runs typecheck, tests, the web build and a Docker build on every pull request.
- Releases are automatic: merging to `main` creates the next version from the commit types.
