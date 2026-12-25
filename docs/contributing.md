# Development guide

For whoever changes the code. The way from an issue to a merged pull request is in
[CONTRIBUTING.md](../CONTRIBUTING.md), the conventions in [CLAUDE.md](../CLAUDE.md), the modules in
[Architecture](architecture.md).

## Running it

```bash
npm run demo          # invented data on :4320: no keys, no AI, no searches
npm run dev:server    # the real server on :4317
npm run dev:web       # the page with Vite on :5173
npm run build:site    # the project's page and its demo, in apps/web/dist-site
```

- The demo's scores and first letter are written by hand (`apps/server/demo/`). `LLM_MODEL=local npm run demo`
  shows the pages as they are before the AI is installed. `scripts/screenshots.sh` takes the pictures of the README
  and of the project's page from it (`DEMO_PORT=4327` when another demo is on).
- A Docker install needs a rebuild after a change: `APP_VERSION=$(git describe --tags --abbrev=0) docker compose
  --profile llm up -d --build`.
- Don't send Telegram messages or search the sources just to test: the alerts reach a real channel, and LinkedIn
  blocks quickly.

## The interface

It is built with [ViraUI](architecture.md#viraui). Who works on it with an AI agent installs ViraUI's skills first,
for all their projects, so that nothing of them ends in this repository:

```bash
npx skills add vira-soft/viraui-skills --global
```

Nothing in the interface is made by hand. `viraui-design` comes before any change to a page, with its plan before the
code and its final check after: every control, link, menu, window and layout is a ViraUI component with its own props.
Our own CSS is only for what ViraUI has nothing for, and the pull request says which and why. `viraui-a11y` and `viraui-motion` are for accessibility and movement.

## Tests

| Command | What it checks | When |
|---|---|---|
| `npm run typecheck && npm test` | Both workspaces, with Node's test runner and no browser: keep the logic out of the components. Also these docs: links, generated parts, a meaning for every column | Before every commit |
| `npm run eval` | The scores of invented postings, with the real prompt and model ([Scoring](scoring.md#the-eval)) | After changing the scoring prompt, `judge.ts`, `rater.ts`, `facts.ts`, the company summary or the model |
| `npm run eval:examples` | Which rated postings the AI gets as examples | After changing `embeddings.ts`, how they are picked or the comparing model |

The tests never open the real database, profiles or keys (`apps/server/test/setup.ts`).

## Keeping the docs current

A change updates its page in the same pull request, and whatever else it has made old: `git grep` the old name, words
or number before opening it. Keep it short: say once what neither the screen nor the code already says.

| Change | Update |
|---|---|
| A route or a live event (`shared/api.ts`) | `npm run docs` regenerates [API](api.md) |
| A migration (`db/migrations.ts`) | `npm run docs`, then the meaning of each new column in [Data model](data-model.md) |
| A new outbound request | [Privacy](privacy.md) |
| A source, its limits or its etiquette | [Sources](sources.md), `.env.example`, CLAUDE.md («Sources etiquette») |
| The scoring prompt, `judge.ts`, `rater.ts`, `facts.ts` | [Scoring](scoring.md), `PROMPT_VERSION` |
| `embeddings.ts`, the examples, the comparing model | [Scoring](scoring.md) |
| Something the user sees and the screen doesn't explain | [User guide](user-guide.md), with the UI's words |
| Installing, `.env`, Docker, backups | [Install](install.md) |
| The desktop app (`apps/desktop`, `scripts/build-desktop.ts`) | [Install](install.md#the-desktop-app), [Architecture](architecture.md) |
| A module, a loop or a folder | [Architecture](architecture.md) |
| Anything one can see | The demo on [the project's page](https://m-bonanno.github.io/job-radar/): `npm run build:site`, then try it there. A new route needs its answer in `apps/web/site/server.ts`, a new page's data in `apps/server/demo/` |
| What «Da vedere», an open posting, the letter or an alert looks like | The pictures: `scripts/screenshots.sh` |
| What the app does, needs or sends out | README.md, the project's page (`apps/web/site/Page.tsx`) |
| The project's page (`apps/web/site`) | [Architecture](architecture.md#appswebsite) |
| Timetables, routing, where the work is | [Transit](transit.md) |

Outside the repository, the maintainer's to change: the description, the topics and the social preview on GitHub, their
profile's README, the Telegram channel's picture, the project on LinkedIn.

Before a release, `npm run averages:update` brings «La mia carriera» the last months' prices (Eurostat, no key).

## Releases

The maintainer makes them by hand (#143): Actions → Release → «Run workflow» on `main`. semantic-release reads the
commits since the last one (`fix` → patch, `feat` → minor), creates the tag and a draft GitHub release. The same run
publishes the Docker image, attaches the desktop installers and, once they are there, publishes the release and [the
project's page](https://m-bonanno.github.io/job-radar/). The app shows the latest tag as its version.

- If one system's installer fails, the release comes out without it: run its job again to add it.
- The page alone: Actions → Project page → «Run workflow» on `main`.
- If the run stops before the installers are attached, the release stays a draft, which only maintainers see: run the
  failed jobs again.
- The installers are signed with the `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` secrets, in
  the job that attaches them; the public half is in `apps/desktop/src-tauri/tauri.conf.json`. A file it can't sign
  stops the job: the release stays a draft.
- `main` takes only pull requests whose checks pass and that the maintainer approved (#146). The maintainer's own,
  which nobody else can approve, are merged with `gh pr merge <n> --squash --admin` once the checks pass.

## How it's made

Job Radar is used every day in a real job search. It is written with the help of [Claude
Code](https://claude.com/claude-code), Anthropic's coding assistant: every change is reviewed and tested.
