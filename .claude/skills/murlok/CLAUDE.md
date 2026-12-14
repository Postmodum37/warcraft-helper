# Murlok

Murlok.io skill for looking up what top-ranked players are actually running.

## Skill

The main skill is defined in `SKILL.md`. When answering "what are top players using" questions:

1. Read `SKILL.md` for instructions and decision logic
2. Use URL patterns from `references/urls.md`
3. Follow extraction/fallback instructions in `references/parsing.md`
4. Fetch pages directly via `WebFetch` or a CLI fetch such as `curl -sL` / your agent's web fetch tool — spec pages return full pre-rendered HTML (verified 2026-12-14)

## No Credentials Required

Murlok.io data is publicly accessible. No API key needed.

## Limitations

- **Pre-rendered HTML (verified 2026-12-14):** plain HTTP to spec pages returns full data (~330 KB: Top 50, stat priority, BiS, talents, enchants, gems, embellishments) despite an embedded WASM hydration loader for interactive widgets — direct fetch is the primary path
- **Meta pages work** — `/meta/{role}/{mode}` returns actual ranking data
- **No raid data** — M+ and PvP only
- Falls back to providing URLs + supplementing with Archon data only if a fetch returns incomplete/skeleton content

## Current Content (Midnight Expansion)

- Current M+: Midnight Season 2 (verified 2026-12-14)
- Data: top 50 players per spec, refreshed every 8 hours
