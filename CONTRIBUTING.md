# Contributing

Thanks for helping! Job Radar is a small project. Everything in the repository is in English; only the
user interface, Telegram messages and the AI's reasons are in Italian (the users are Italian).

## How we work: issue → pull request → release

1. **Open an issue** from a template. Blank issues are off: the templates ask what the work needs, and remind
   you to leave personal data out.

   | Template | For |
   |---|---|
   | Bug | Something doesn't work as it should |
   | Idea | A new feature, a job source, an improvement |
   | Look or wording | Something that looks wrong or is hard to understand |
   | Task | Planned work (from a review, a decision or the plan): goal, work items, done when |
   | Installation report | How installing went on your computer, working or not (Windows and Mac above all) |

2. **Agree on it in the issue** before writing code for anything bigger than a small fix. The maintainer
   labels it (see below). **To take an issue, say so in a comment**, and the maintainer assigns it to you (only
   people with access to the repository can assign). An issue without an assignee is free; say so if you stop.
3. **Work on a branch of your fork** (your copy of the repository on GitHub), named after the issue:
   `12-strip-count`, never on `main`.
4. **Open a pull request** from the template: `Closes #12` (or `Part of #12` when the issue needs more than
   one), what changes, and the checklist. Its **title follows Conventional Commits** in lower case (`fix: the strip shows the right
   count`): the pull request is merged as one commit with that title, and semantic-release reads it to make
   the next version (`fix` → patch, `feat` → minor) and its release notes. CI checks the title.
5. **Review.** CI runs the checks below; on your first pull request they start once the maintainer approves
   the run. The maintainer reviews every pull request (CODEOWNERS), and only the maintainer merges: `main`
   takes only pull requests whose checks pass and that the maintainer approved, and a commit pushed after the
   approval needs a new one. Nobody pushes to `main` directly. What is merged goes out with the next release,
   which the maintainer makes by hand.

## Labels and assignees

Every issue has a **type** and a **priority**; the templates set the type, the maintainer the priority.

| Label | Means |
|---|---|
| `bug` | Something doesn't work as it should |
| `enhancement` | A new feature or an improvement |
| `ui` | Look, layout or wording |
| `accessibility` | Keyboard, screen readers, contrast, touch targets |
| `documentation` | README, guides, comments |
| `security` | Security or privacy |
| `decision` | Needs the maintainer's choice before anyone codes it |
| `priority: high` | Fix first: it breaks something or exposes data |
| `priority: medium` | Important, after the high ones |
| `priority: low` | Nice to have |
| `good first issue` | Small and self-contained: a good start |

A pull request carries **the same labels as its issue**, and its author is its assignee: the maintainer sets
them when the author can't. Pick free issues by priority: `priority: high` first.

## Ground rules

- **Privacy first.** Nothing personal may leave the user's computer: the CV goes only to the local AI, the
  home position is never sent anywhere. Don't add telemetry or third-party calls that carry user data; if a
  new service is called, [docs/privacy.md](docs/privacy.md) must say what it receives.
- **No real people's data in the repository**: no names, addresses, CVs or real postings' details in code,
  tests, docs or screenshots. Use invented data and the demo (`npm run demo`), which runs on invented
  postings.
- **No scraping behind protections.** Sources use an official API or public pages read politely; never
  bypass bot checks, logins or rate limits (see `apps/server/src/sources/README.md`).
- **Generic code.** No candidate's names, places or preferences in code, prompts or defaults: they belong in
  the profile. Italian UI text is gender-neutral ("Segretario/a").
- Read [CLAUDE.md](CLAUDE.md) for the conventions (it is short) and [docs/](docs/README.md) for how it works:
  the [module map](docs/architecture.md), the [data model](docs/data-model.md), the [API](docs/api.md).

## Checks

| Check | Where | What it does |
|---|---|---|
| Safety | pre-commit hook and CI | Refuses `private/`, `data/`, `.env`, databases, models, keys and tokens (`scripts/check-safety.mjs`); on your computer also the names, address, phone and email of the profiles in `private/profiles/` |
| Commit message | commit-msg hook | Conventional Commits, lower-case subject, header ≤ 100 characters |
| Pull request title | CI | The same rule (it becomes the release commit) |
| Linked issue | CI | A warning when the description doesn't close an issue |
| Sensitive files | CI | A warning on changes to workflows, hooks, scripts, Docker, dependencies and the access code: they can run code on users' computers or publish releases, so they get a line-by-line review |
| Typecheck, tests, build | CI | `npm run typecheck`, `npm test`, the web build, shell scripts parse |
| Docker | CI | The Compose files are valid; the image builds and starts from empty folders and on the data the last release left (an update, with the copy made before it), answering with its own version (`scripts/smoke.sh`) |

Dependencies are installed in CI with `--ignore-scripts`. A new dependency runs on every user's computer:
avoid it when a few lines will do, and explain it in the pull request.

## Development

```bash
npm install                 # also enables the commit hooks
npm run demo                # builds the page, then the app on invented data at http://127.0.0.1:4320 (no keys, no AI)
npm run dev:server          # the real server on :4317 (needs an LLM server, see docs/install.md)
npm run dev:web             # UI on :5173
npm run typecheck && npm test   # both workspaces (and the docs)
npm run docs                # after changing a route or a migration: docs/api.md, docs/data-model.md
```

More in the development guide, [docs/contributing.md](docs/contributing.md): tests, the eval, and which docs page a
change updates.

- The server runs TypeScript directly with Node 24 (type stripping): only erasable syntax (no enums,
  namespaces or parameter properties).
- Tests use Node's test runner in each workspace: `apps/server/test` (server and `shared/`) and `apps/web/test`
  (the web app's logic in `src/lib/`, run without a browser: keep logic out of the components, in plain functions).
- Changing the scoring prompt, `judge.ts`, `rater.ts` or `facts.ts`: run `npm run eval` (it needs the local
  AI), bump `PROMPT_VERSION`, and say in the pull request how the metrics moved.
- Keep server and web in sync through `shared/` (types, rules, labels); don't duplicate thresholds.

## Security

Report vulnerabilities privately, see [SECURITY.md](SECURITY.md).
