# WoW Check

Hub/router skill that orchestrates all WoW data-source skills.

## Skill

The main skill is defined in `SKILL.md`. This is the catch-all WoW skill that:

1. Classifies user intent
2. Routes to the right spoke(s): the 5 data-source spokes raiderio, archon, murlok, sim, warcraftlogs; mechanic-by-mechanic raid log reviews (with a WarcraftLogs report URL) redirect to `/raid-review`, the 6th sibling skill
3. Synthesizes unified answers

## Dependencies

All sibling skills:
- `raiderio` — M+ scores, runs, rankings (Raider.IO API)
- `archon` — Tier lists, meta builds, gear (Archon.gg)
- `murlok` — Top player builds (Murlok.io; verified 2026-12-14: spec pages return full pre-rendered HTML via plain HTTP — fetch directly, Archon fallback only on incomplete responses)
- `sim` — SimulationCraft sims (SimHammer Docker + Raidbots)
- `warcraftlogs` — Raid/M+ combat logs (WarcraftLogs API)

## Current Content (Midnight Expansion)

Defers to each spoke for current content defaults:
- Raid: The Venomous Abyss (Midnight Season 2, WCL zone 53)
- M+ Season: Midnight Season 2 (WCL zone 55; Raider.IO `season-mn-2`)
- Expansion: Midnight (ID 7)
