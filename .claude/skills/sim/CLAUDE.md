# Sim Project

This project contains a simulation skill for running SimulationCraft sims and fetching Raidbots data.

## Skill

The main skill is defined in `SKILL.md`. When answering sim or gear questions:

1. Read `SKILL.md` for instructions and decision logic
2. Consult `references/simhammer-api.md` for SimHammer API details
3. Consult `references/raidbots-data.md` for Raidbots public endpoints
4. Consult `references/simc-input.md` for SimC profile format
5. Run sims via `.claude/skills/sim/scripts/sim.sh <command> <args>` (or `${CLAUDE_SKILL_DIR}/scripts/sim.sh` in Claude Code)
6. Fetch Raidbots data via `.claude/skills/sim/scripts/raidbots.sh <command> <args>`

## Configuration

SimHammer URL is configured in `.claude/skills/sim/.env` (never commit this file). Defaults to `http://localhost:8000`. SimHammer is [github.com/sortbek/simcraft](https://github.com/sortbek/simcraft), Docker image `ghcr.io/sortbek/simcraft:latest`, port `8000` (desktop app: `http://127.0.0.1:17384`).

## sim.sh CLI

- `sim.sh quick-sim <profile-file>`, `sim.sh stat-weights <profile-file>`
- `sim.sh top-gear <profile-file> <items-json-or-file> [items-by-slot-json-or-file]` — requires `selected_items` JSON object or file; optional `items_by_slot`
- `sim.sh droptimizer <profile-file> <drop-items-json-or-file>` — requires `drop_items` JSON array/object or file
- `sim.sh status <job-id>`, `sim.sh result <job-id>`, `sim.sh health`

## Dependencies

- SimHammer Docker container (for running new sims)
- Raidbots public API (for existing reports and static game data, no auth needed)
