# Contributing

Thanks for helping! The repository is in English; only the interface, the Telegram messages and the AI's reasons
are in Italian.

## From an issue to a merged pull request

1. **Open an issue** from a template, or say in a comment that you take one: those without an assignee are free.
   For anything bigger than a small fix, agree on it there before you write code.
2. **Work on a branch of your fork**, named as [Conventional Branch](https://conventionalbranch.org) says, with the issue:
   `feat/12-status-count`, `fix/…`, or `chore/…` for docs, refactors, tests and tools.
3. **Open a pull request** with `Closes #12`. Its title follows [Conventional
   Commits](https://www.conventionalcommits.org) in lower case (`fix: the status icon shows the right count`), because it
   becomes the commit and a line of the release notes.
4. **The maintainer reviews and merges it**, once the checks pass. On your first pull request they start after the
   maintainer's approval. It goes out with the next release.

## Labels

Every issue has a type and a priority, and its pull request carries the same ones.

- **Type:** `bug`, `enhancement`, `ui` (look or wording), `accessibility`, `documentation`, `security`, `decision`
  (the maintainer chooses before anyone codes it).
- **Priority:** `priority: high` (it breaks something or exposes data), `priority: medium`, `priority: low`.
- **`good first issue`:** small and self-contained, a good start.

## Ground rules

- **Privacy first.** No telemetry, and no call that carries someone's data. A new request to the internet goes into
  [docs/privacy.md](docs/privacy.md).
- **Invented data only.** No real names, addresses, CVs or postings in code, tests, docs or screenshots.
- **No way round protections.** A source uses an official API or public pages, read politely; never past a bot
  check, a login or a rate limit ([adding a source](apps/server/src/sources/README.md)).
- **Generic code.** One person's names, places and preferences belong in their profile. Italian text is
  gender-neutral («Segretario/a»).
- **Few dependencies.** Each one runs on every user's computer: explain a new one in the pull request.

## Trying your change

```bash
npm install                      # also turns on the commit hooks
npm run demo                     # the app on invented data, at http://127.0.0.1:4320
npm run typecheck && npm test    # what CI runs too
```

The hooks refuse private data, keys and badly written commit messages. The rest is in the [development
guide](docs/contributing.md), and the conventions are in [CLAUDE.md](CLAUDE.md).

A security problem? [Report it privately](SECURITY.md).
