# Archon

Archon.gg meta data skill for spec tier lists, talent builds, gear, and stat priorities.

## Skill

The main skill is defined in `SKILL.md`. When answering meta/build questions:

1. Read `SKILL.md` for instructions and decision logic
2. Use URL patterns from `references/urls.md`
3. Follow extraction instructions in `references/parsing.md`
4. Fetch pages using `WebFetch` or a CLI fetch such as `curl -sL` / your agent's web fetch tool. Cloudflare caveat: plain fetches to `archon.gg` can hit a Cloudflare human-check / anti-bot challenge — never bypass it; on challenge/empty results, inform the user and give them the direct Archon.gg URL (or use an already-open visible browser session)

## No Credentials Required

Archon.gg data is publicly accessible via web pages.

## Current Content (Midnight Expansion)

- Current raid (S2): The Venomous Abyss, 10 bosses (Heroic/Mythic)
- Current M+: Midnight Season 2
- Data: rolling 14-day window from top 50% of parses
