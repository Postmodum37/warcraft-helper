---
name: murlok
description: Look up what top-ranked players are actually running from Murlok.io — talents, gear, enchants, gems, embellishments, and stat priorities by spec. Use when the user asks "what are top players running", "what do the best players use", "murlok", "top player builds", or wants to see real equipped gear from top-performing players rather than aggregated parse data. Covers M+ and PvP content (no raid data). Verified 2026-12-14: spec pages return full pre-rendered HTML via plain HTTP, so fetch them directly (Archon fallback only on incomplete responses).
---

# Murlok Skill

You can look up what the top-ranked players are actually running for any spec using Murlok.io. This covers real equipped gear, talents, enchants, gems, embellishments, and stat priorities sourced from the top 50 players via the Blizzard Battle.net API.

## Current Content Defaults

When the user doesn't specify, default to:

- **Expansion**: Midnight
- **M+ Season**: Midnight Season 2 (verified 2026-12-14)
- **Default Mode**: `m+` (Mythic+)
- **IMPORTANT: No raid mode exists.** Murlok.io does not have raid data. For raid builds, redirect to Archon or WarcraftLogs.

## How It Works

1. **Determine spec and mode** — figure out the class, spec, and content mode (M+, PvP variant) the user is asking about
2. **Construct the URL** — use patterns from `references/urls.md`
3. **Fetch the spec page directly (primary path)** — via `WebFetch` or a CLI fetch such as `curl -sL` / your agent's web fetch tool, and extract Top 50 / gear / stat / talent data from the returned HTML
4. **If the fetch returns incomplete/skeleton content or fails:** give the user the direct Murlok URL and supplement with Archon data for talent builds and stat priorities

## Rendering (verified 2026-12-14)

Plain HTTP (`curl -sL` / `WebFetch` or your agent's web fetch tool) to spec pages like `https://murlok.io/mage/frost/m+` returns full pre-rendered HTML (~330 KB) containing the Midnight Season 2 guide headings, Top 50 players, Stat Priority, Optimal Secondary Stats, BiS Gear, Talents, Enchants, Gems, and Embellishments. The page still embeds a WASM hydration loader for interactive widgets, but the data is in the initial HTML — fetch directly first. Meta ranking pages (`/meta/{role}/{mode}`) likewise return data.

### Fallback (only on incomplete fetch)

When a fetch returns incomplete/skeleton content:

1. **Always give the user the direct Murlok URL** so they can view the full interactive page
2. **Fetch the meta page** if the question involves spec rankings — this data is accessible
3. **Supplement with Archon data** for specific build details (talents, stats, gear)
4. **Clearly note data sources** — tell the user what came from where

## Data Available

Each Murlok spec page (viewable in browser) contains:

- **Top Players** — top 50 players with names, realms, scores
- **Stat Priority** — stat distribution from top players' actual gear
- **Class Talents** — heatmap of talent point allocation
- **Spec Talents** — heatmap of spec talent choices
- **Hero Talents** — sub-tabs per hero talent path
- **Best-in-Slot Gear** — actual equipped items from top players
- **Embellishments** — crafted embellishment usage
- **Enchantments** — enchant choices across all slots
- **Gems** — gem choices and distribution
- **Races** — racial distribution among top players

Data is sourced from the top 50 players per spec via Blizzard Battle.net API, refreshed every 8 hours.

## Presenting Results

- **Always provide the Murlok URL** alongside the extracted data (primary path is direct fetch of the pre-rendered HTML)
- When supplementing with Archon data, clearly label: "From Archon (top parses)" vs "See Murlok for top player gear/enchants/gems"
- Highlight what Murlok uniquely offers: actual equipped gear, embellishments, racial distribution, gem/enchant specifics
- For meta/ranking questions, present the scraped meta page data directly
- Format as a practical "here's what to run" answer, not just links

## Error Handling

- **Incomplete/skeleton fetch (spec pages):** Fall back to providing the URL + supplementing with Archon data. (Verified 2026-12-14: normal fetches return full pre-rendered HTML; skeleton-only is the exception, not the norm.)
- **Spec not found:** Check class/spec spelling against the list in `references/urls.md`. Common mistakes: "beastmastery" should be "beast-mastery", "dk" should be "death-knight".
- **User asks for raid builds:** Murlok has no raid mode. Redirect to Archon (`/archon` skill) or WarcraftLogs for raid-specific data. Explain that Murlok tracks M+ and PvP only.
- **Mode not recognized:** Default to `m+` if ambiguous. PvP modes are `solo`, `2v2`, `3v3`, `blitz`, `rbg`.
- **Meta page fetch fails:** Fall back to providing the URL and supplementing with Archon tier list data.

## Reference Files

- `references/urls.md` — URL patterns for spec builds and meta rankings
- `references/parsing.md` — verified rendering/fetch details and fallback strategy
