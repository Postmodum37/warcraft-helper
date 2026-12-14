# Raider.IO

Raider.IO API skill for querying Mythic+ data.

## Skill

The main skill is defined in `SKILL.md`. When answering M+ questions:

1. Read `SKILL.md` for instructions and decision logic
2. Use endpoint docs from `references/endpoints.md`
3. Consult `references/schema.md` for response shapes
4. Execute queries via `.claude/skills/raiderio/scripts/rio.sh <endpoint> [params...]` (or `${CLAUDE_SKILL_DIR}/scripts/rio.sh` in Claude Code). `rio.sh` automatically URL-encodes query parameters — pass `name="Blood Legion"` / `name=Yézo` naturally; no manual `+` or `%20`.

## No Credentials Required

The Raider.IO API is free and public. No `.env` file or API key needed.

## Current Content (Midnight Expansion)

- Current M+ season: MN Season 2 (slug: `season-mn-2`, `blizzard_season_id: 18`)
- Current raid: The Venomous Abyss (slug: `the-venomous-abyss`)
- Expansion ID: 11
- Dungeons: AOF, DON, KR, MR, RLP, TOS, BV, VSA (canonical table in `references/schema.md`)
