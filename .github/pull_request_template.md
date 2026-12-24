<!-- Title: Conventional Commits, lower case, e.g. "fix: the status icon shows the right count" (it becomes the
     release note when the PR is merged). -->

Closes #<!-- issue number -->

## What changes

<!-- In a few lines: what and why. Screenshots for anything visible (from the demo: npm run demo). -->

## Checklist

- [ ] It solves the linked issue, and nothing unrelated
- [ ] `npm run typecheck` and `npm test` pass; new logic has a test
- [ ] Scoring prompt, `judge.ts`, `rater.ts` or `facts.ts` changed: `npm run eval` run, `PROMPT_VERSION` bumped
- [ ] No real personal data (names, addresses, CVs, real postings' details) in code, tests, docs or screenshots
- [ ] No new outbound request carrying user data; if a new service is called, `docs/privacy.md` says so
- [ ] New dependencies: none, or explained below (they run on users' computers)
- [ ] The docs page of what changed is updated (`docs/`); routes or migrations changed: `npm run docs` run
- [ ] Nothing it made old is left: names and words searched for, the demo tried (`npm run build:site`), README and pictures
- [ ] UI text in Italian and gender-neutral; code, comments and docs in English
