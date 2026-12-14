# Raid Review

Raid review tool for World of Warcraft guilds. Analyzes WarcraftLogs reports and provides mechanic-focused improvement feedback with linked video/guide resources.

## Skill

The main skill is defined in `SKILL.md`. It orchestrates:
1. WarcraftLogs API queries (via `.claude/skills/warcraftlogs/scripts/wcl.sh`; or `${CLAUDE_SKILL_DIR}/../warcraftlogs/scripts/wcl.sh` in Claude Code)
2. Log analysis using `references/analysis-guide.md`
3. Web search (`WebSearch` or your agent's web search tool) for resources using `references/resource-sources.md`

## Dependencies

- **warcraftlogs skill** — sibling skill at `.claude/skills/warcraftlogs/` (or `${CLAUDE_SKILL_DIR}/../warcraftlogs/` in Claude Code)
  - `scripts/wcl.sh` — API query execution (OAuth + GraphQL)
  - `references/queries.md` — query templates (#4, #5, #6, #7, #9, #14, #16, #17, #18); #17 is event-window forensics (narrow `<=30s`, `includeResources: true` lethal sequences)
  - `references/schema.md` — full GraphQL schema
- **WCL credentials** — `WCL_CLIENT_ID` and `WCL_CLIENT_SECRET` in env vars or `.claude/skills/warcraftlogs/.env`

## Current Content

Defers to the warcraftlogs skill for current raid/zone IDs. Currently:
- Raid: The Venomous Abyss (Midnight Season 2, zone ID 53, difficulty 3 for Normal, 4 for Heroic, 5 for Mythic)
- M+ Season 2: zone ID 55 (see warcraftlogs skill for the canonical encounter tables)
- Expansion: Midnight (ID 7)
