# Warcraft Helper

Claude Code skills for World of Warcraft raid analysis, character audits, and theorycraft.

## Skills

- **`/warcraftlogs`** — Query the WarcraftLogs v2 GraphQL API for raid/M+ data.
- **`/raid-review`** — Analyze a raid log and produce mechanic-focused improvement feedback with video/guide resources.
- **`/raiderio`** — Query the Raider.IO API for M+ scores, run history, rankings, and character profiles.
- **`/archon`** — Fetch spec tier lists, meta builds, gear, and stat priorities from Archon.gg.
- **`/murlok`** — Look up what top players are actually running from Murlok.io (M+ and PvP).
- **`/sim`** — Run SimulationCraft simulations via SimHammer and fetch Raidbots data.
- **`/wow-check`** — Smart router that answers any WoW question by routing to the right skill(s). Full character audits.

All skills live in `.claude/skills/` and are auto-discovered. Each skill has its own `SKILL.md` (instructions), `CLAUDE.md` (project context), and `references/` (query templates, schema, analysis guides).

## Project Structure

```
.claude/
  skills/
    warcraftlogs/       # WarcraftLogs v2 GraphQL API
      SKILL.md
      CLAUDE.md
      scripts/wcl.sh    # OAuth + GraphQL query runner (curl/python3)
      references/       # Query templates and API schema
      .env              # WCL_CLIENT_ID, WCL_CLIENT_SECRET (not committed)
    raid-review/        # Raid log analysis (depends on warcraftlogs)
      SKILL.md
      CLAUDE.md
      references/       # Analysis framework and resource discovery
    raiderio/           # Raider.IO API (M+ scores, rankings)
      SKILL.md
      CLAUDE.md
      scripts/rio.sh    # REST API query runner (curl/python3)
      references/       # Endpoint catalog and response schema
    archon/             # Archon.gg (tier lists, builds, gear)
      SKILL.md
      CLAUDE.md
      references/       # URL patterns and HTML parsing guide
    murlok/             # Murlok.io (top player builds, M+ and PvP)
      SKILL.md
      CLAUDE.md
      references/       # URL patterns and WASM/HTML parsing guide
    sim/                # SimulationCraft via SimHammer + Raidbots data
      SKILL.md
      CLAUDE.md
      scripts/sim.sh    # SimHammer API client
      scripts/raidbots.sh  # Raidbots static data fetcher
      references/       # SimHammer API, Raidbots data, SimC input format
      .env              # SIMHAMMER_URL (not committed)
      .env.example
    wow-check/          # Smart router / character audit orchestrator
      SKILL.md
      CLAUDE.md
      references/       # Routing logic and audit template
  settings.local.json   # Local permissions (not committed)
archon-nsrt/            # Userscript, not a skill: Archon top log → NSRT reminder note
  archon-nsrt.user.js   # Per-boss NSRT phase rules (ENCOUNTERS) + core + archon.gg panel
  tailor/               # Node: top logs + one guild's pulls → per-boss cooldown plan as NSRT notes (collect.js, then report.js)
  test/                 # node --test 'test/*.test.js' (run from archon-nsrt/)
  README.md             # Install, use, how each phase rule was checked
test/                   # node --test 'test/*.test.mjs' (offline shell script tests)
```

## Conventions

- **Credentials**: WCL API credentials go in `.claude/skills/warcraftlogs/.env`. SimHammer URL goes in `.claude/skills/sim/.env`. Never commit `.env` files. Exception: the `archon-nsrt` userscript runs in the browser, so it keeps its WCL client in the userscript manager's storage.
- **NSRT phase rules**: `archon-nsrt` mirrors Northern Sky Raid Tools' per-boss phase detection (`EncounterAlerts/<season>/*.lua` in Reloe/NorthernSkyRaidTools). When a new raid tier or NSRT release lands, re-derive the rules and check them against NSRT's own boss timers on several Mythic kills.
- **Skill dependency**: `raid-review` depends on `warcraftlogs` — it uses its `wcl.sh` script and query templates. `wow-check` directly orchestrates 5 data-source spokes (`raiderio`, `archon`, `murlok`, `sim`, `warcraftlogs`) and routes/redirects to `/raid-review` (the 6th sibling skill) for mechanic-by-mechanic raid log reviews.
- **Cross-harness portability**: skills live in `.claude/skills/` (auto-discovered by Claude Code) and also work from other CLI coding agents (`omp`, `agy`, Codex, etc.) via the portable repo-relative script paths in each `SKILL.md` (e.g. `.claude/skills/warcraftlogs/scripts/wcl.sh`; `${CLAUDE_SKILL_DIR}/...` in Claude Code) and CLI fetch fallbacks (`curl -sL` / the agent's web fetch tool) where Claude-Code-only tools are named.
- **Current tier (Midnight Season 2)**: raid The Venomous Abyss (WCL Zone 53), M+ Season 2 (WCL Zone 55; Raider.IO `season-mn-2`). Canonical ID tables live in `warcraftlogs/references/schema.md` and `raiderio/references/schema.md` — prefer dynamic `worldData` / `static-data` lookup when a new tier lands.
- **No-setup skills**: `raiderio`, `archon`, and `murlok` use public APIs or web scraping and need no credentials.
- **Current content defaults**: When no expansion/raid is specified, default to the current tier. Current defaults are maintained in each skill's `SKILL.md`.
