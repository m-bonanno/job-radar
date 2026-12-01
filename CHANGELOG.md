# Changelog

From v0.1.1 on, releases are made by semantic-release and their notes are on
[GitHub Releases](https://github.com/m-bonanno/job-radar/releases). This file keeps the first release.

## [0.1.0] - 2026-12-01

First working release.

### Added

- **Sources:** Jooble official API (country-specific host, `it.jooble.org`), LinkedIn public
  job search (one OR-combined query per track, hourly, pauses 30 min on HTTP 429), Adzuna
  official API (needs a paid plan for regular use). Indeed is not used: its pages sit
  behind a bot check that we don't bypass.
- **Rule filters** before the LLM: excluded keywords, and an area filter by accepted and
  excluded towns/districts (a generic "Perugia" posting is rejected when its description
  names an excluded district). Saving the profile re-runs the filters on every job.
- **Local LLM scoring** with llama.cpp `llama-server` (Qwen3.5 9B, Vulkan): fit score 0-100,
  role track, reasons and red flags in Italian, JSON-schema output.
- **Posting trust check:** company lookup on OpenStreetMap (cached) and the company's recent
  posting history; the LLM rates how genuine the posting looks, with evidence notes.
- **Web UI** (React + Vite, live updates over SSE): inbox / saved / applied / hidden /
  filtered views, score rings, trust tags, company box, Google Maps and posting links,
  full description, stats, zone and role filters, "hide fluff" toggle, profile editor with
  clickable district chips, source status page.
- **Telegram alerts** to a channel: only postings found after alerts are switched on, above
  the score threshold and not low-trust; Maps link and trust rating in each message.
  Per-job and bulk resend that skips messages still present in the channel.
- **Access from the home network** (`HOST=0.0.0.0`) protected by `UI_PASSWORD`.
- **systemd user services** for the server and the LLM (the model is unloaded from VRAM
  after 5 idle minutes).

[0.1.0]: https://github.com/m-bonanno/job-radar/releases/tag/v0.1.0
