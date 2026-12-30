# Hermes Pulse

Live public **Growth, Onboarding Friction, Paid Media & Partnerships Studio** built directly on real telemetry from [`NousResearch/hermes-agent`](https://github.com/NousResearch/hermes-agent).

- **Live App:** https://tacos4lifebro.github.io/hermes-pulse/
- **Companion Skills Repo:** https://github.com/Tacos4lifebro/hermes-gtm-workflows
- **Author:** Jonathan Ortiz ([@Tacos4lifebro](https://github.com/Tacos4lifebro) · [leveragelabstore.com](https://leveragelabstore.com))

## What It Does

1. **Live Friction Radar:** Reads real open-issue counts, releases, and clickable threads from `NousResearch/hermes-agent` across 8 friction buckets (`Desktop & OS`, `Feature Demand`, `Tools & Skills`, `Install & Update`, `Enterprise`, `Mobile`, `Auth & Billing`, `Urgent P0/P1`), with a live GitHub API refresh button and an optional 6-hour GitHub Action template at `scripts/refresh-pulse.yml.example` — paired with copyable PM/growth experiment specs.
2. **Skill Share-Card Studio:** Loads any real `SKILL.md` (5 real presets, live GitHub fetch, or paste), audits it in-browser using a JavaScript port of Nous's `tools/skill_linter.py` and `tools/skills_guard.py`, and renders a downloadable `1200x630` OpenGraph/X/LinkedIn PNG share card with install command.
3. **Paid Media & Comparison Lab:** Interactive brand vs. non-brand Google Search and Meta CAC model with console overcount correction, 6-month expansion/renewal cash payback curves, local CSV import, explicit blind-spot tracking, and a before/after paid comparison-page teardown.
4. **Partner Triage & US↔Global Overlap:** Interactive 5-criterion weighted scorer (`P0`–`P3`), owner routing, 24-hour SVG timezone overlap visualizer (including `UTC-5` ↔ China `UTC+8`), and 1-click executive deal-brief export.

## Zero-Dependency Architecture

- Static ES2022 modules + handcrafted Swiss-grid CSS + HTML5 `<canvas>` + crisp inline SVG charts.
- Zero `npm install`, zero build step, zero runtime secrets.
- Palette: Obsidian `#09090B` / `#FAFAFA` Dual-Mode with Cobalt `#2563EB` and Emerald `#10B981` (zero orange).

## Local Development & Tests

```bash
node --test tests/app.test.mjs
python3 scripts/fetch_live_pulse.py --out data/hermes_live_snapshot.json
python3 -m http.server 8080
```

## License

MIT — see [`LICENSE`](LICENSE).
