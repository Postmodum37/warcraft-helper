# WarcraftLogs Project

This project contains a WarcraftLogs API skill for querying WoW raiding and M+ data.

## Skill

The main skill is defined in `SKILL.md`. When answering any WoW-related question:

1. Read `SKILL.md` for instructions and decision logic
2. Use query templates from `references/queries.md`
3. Consult `references/schema.md` for the full API schema
4. Execute queries via `.claude/skills/warcraftlogs/scripts/wcl.sh '<GRAPHQL_QUERY>'` (or `${CLAUDE_SKILL_DIR}/scripts/wcl.sh` in Claude Code)

## Credentials

API credentials are stored in `.env` (never commit this file). The `wcl.sh` script loads them automatically.

## Current Content (Midnight Expansion)

- Current raid (S2): The Venomous Abyss (zone 53, 10 bosses)
- Current M+ season (S2): Mythic+ Season 2 (zone 55)
- Canonical ID tables live in `references/schema.md`; prefer dynamic `worldData` lookup (`zones(expansion_id: 7)` / `zone(id: $ID) { encounters { id name } }`) when a new tier lands.
