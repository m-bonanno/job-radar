# Contributing

The development guide: how work flows, how to run and test the code, and which page of these docs a change must
update. The process for outside contributors (issue templates, labels, the checks CI runs) is in
[CONTRIBUTING.md](../CONTRIBUTING.md); the conventions for coding agents are in [CLAUDE.md](../CLAUDE.md).

## How work flows: issue → branch → pull request

1. **An issue** for every piece of work, from a template, with a type label and a priority. Whoever takes it is its
   assignee from the start.
2. **A branch** named after the issue (`12-strip-count`), never `main`.
3. **A pull request** that closes the issue (`Closes #12`), with the issue's labels and the same assignee. Its
   title follows [Conventional Commits](https://www.conventionalcommits.org/) in lower case: the pull request is
   merged as one commit with that title.
4. **Review and merge** by the maintainer alone (#146). A ruleset lets `main` take only pull requests whose checks
   pass and that a code owner, the maintainer, approved; a commit pushed after the approval dismisses it. The
   maintainer's own pull requests, which their author can't approve, are merged with the admin bypass once the
   checks pass (`gh pr merge <n> --squash --admin`). Merging to `main` runs the checks again. Nobody pushes to
   `main` directly, the maintainer included: the bypass works only when merging a pull request. Outside
   contributors work on a fork, and the first time their checks start once the maintainer approves the run.
5. **A release, by hand** (#143): Actions → Release → «Run workflow» on `main`, when the maintainer decides
   (one branch, no develop; the release job runs only when the repository's owner started it, #146).
   semantic-release reads every commit since the last release, creates the next `vX.Y.Z` tag and GitHub release
   (`fix` → patch, `feat` → minor), publishes the Docker image and attaches the desktop app's installers for
   Windows, Mac and Linux (`desktop.yml`; if one system's build fails, run its job again and the installers are
   attached once more; Actions → Desktop app → «Run workflow» with a release's tag builds and attaches them again).
   With them goes `latest.json`, what the app's «Aggiorna ora» installs: the packages are signed with the project's
   key, the `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` secrets (its public half is in
   `apps/desktop/src-tauri/tauri.conf.json`).
   The app shows the latest tag as its version; `package.json` versions are not bumped.

## Commits

- Conventional Commits, enforced by commitlint (the husky `commit-msg` hook): types `feat`, `fix`, `hotfix`,
  `refactor`, `test`, `chore`, `docs`, `style`, `perf`, `ci`, `build`, `release`, `revert`; **lower-case subject**;
  header ≤ 100 characters.
- Avoid `!` and `BREAKING CHANGE` unless really intended: they bump the major version.
- The pre-commit hook runs the safety check (`scripts/check-safety.mjs`): no private data, keys or the local
  profiles' names and address in a commit.

## Running it

```bash
npm install                 # also enables the commit hooks
npm run demo                # builds the page, then the app on invented data at http://127.0.0.1:4320 (no keys, no AI)
npm run dev:server          # the real server on :4317 (needs an LLM server: Install)
npm run dev:web             # Vite on :5173, proxies /api
```

- `npm run demo` opens the app with invented data on :4320 (no sources, Telegram or maps). Its scores and its first
  letter are written by hand (`apps/server/demo/`), so it shows an AI also on a computer without one;
  `LLM_MODEL=local npm run demo` shows the pages as they are before the AI is installed.
  `scripts/screenshots.sh` takes the README images from it, light and dark, with a mock of the Telegram alerts
  (`apps/server/demo/telegram.ts`) and the eight themes side by side.
- After a code change on a Docker install: `APP_VERSION=$(git describe --tags --abbrev=0) docker compose --profile llm up -d --build`
  (the image holds the code and the built UI).
- Don't trigger Telegram sends, resends or source polls just to test: alerts go to a real channel, and LinkedIn
  rate-limits quickly.

## Tests

- `npm run typecheck` and `npm test` before committing: both check the two workspaces, the server's tests in
  `apps/server/test` (server and `shared/`) and the web app's in `apps/web/test` (its logic in `src/lib/`, run with
  Node's test runner, no browser: keep logic out of the components, in plain functions).
- `apps/server/test/setup.ts` gives each test process empty scratch folders: tests never open the real database,
  profiles or keys.
- `npm test` also checks these docs: the generated parts of [API](api.md) and [Data model](data-model.md) must match
  the code, every database column needs a meaning, and every relative link must lead to a page and heading that
  exist (`apps/server/test/docs.test.ts`).
- `npm run eval` scores invented postings with the real prompt and model: run it before changing the scoring
  prompt, `judge.ts`, `rater.ts`, `facts.ts`, the company summary or the model ([Scoring](scoring.md#the-eval)).
  `npm run eval:examples` checks which rated postings the taste question gets as examples: run it before changing
  `embeddings.ts`, how the examples are picked or the comparing model.

## Keeping the docs current

A change updates its docs page in the same pull request:

| Change | Update |
|---|---|
| A route or a live event (`shared/api.ts`) | `npm run docs` regenerates [API](api.md) |
| A migration (`db/migrations.ts`) | `npm run docs`, then write the meaning of each new column in [Data model](data-model.md) |
| A new outbound request (a service, a page read) | [Privacy](privacy.md), and the README's privacy summary if it changes |
| A source, its limits or its etiquette | [Sources](sources.md), `.env.example`, CLAUDE.md («Sources etiquette») |
| The scoring prompt, `judge.ts`, `rater.ts`, `facts.ts` | [Scoring](scoring.md); `PROMPT_VERSION`; `npm run eval` |
| `embeddings.ts`, the examples of the taste question, the comparing model | [Scoring](scoring.md); `npm run eval:examples` |
| Something the user sees (a tab, a list, a button, a message) | [User guide](user-guide.md), with the UI's words |
| Install, `.env`, Docker, backups | [Install](install.md) |
| The desktop app (`apps/desktop`, `scripts/build-desktop.ts`) | [Install](install.md#the-desktop-app), [Architecture](architecture.md) |
| A new module, loop or folder | [Architecture](architecture.md) |
| Timetables, routing, the workplace order | [Transit](transit.md) |

## How it's made

Job Radar is used every day in a real job search. It is written with the help of
[Claude Code](https://claude.com/claude-code), Anthropic's coding assistant: every change is reviewed and tested,
with automated tests, a test set for the AI (`npm run eval`), CI checks and the privacy rules written in
[CLAUDE.md](../CLAUDE.md). Other coding agents start from [AGENTS.md](../AGENTS.md).
