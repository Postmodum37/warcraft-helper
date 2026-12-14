# Murlok.io Parsing Guide

## Rendering (verified — fetch directly)

**Last verified: 2026-12-14**

Plain HTTP (`curl -sL` / `WebFetch` or your agent's web fetch tool) to spec pages returns full pre-rendered HTML (~330 KB). Verified live on `https://murlok.io/mage/frost/m+`: the response contains the Midnight Season 2 guide headings, Top 50 players, Stat Priority, Optimal Secondary Stats, BiS Gear, Talents, Enchants, Gems, and Embellishments. The page still embeds a WASM hydration loader for interactive widgets, but the build data is present in the initial HTML — direct fetch is the primary extraction path.

### What a Fetch Returns for Spec Pages

- Site header and navigation
- Midnight Season 2 guide sections with data: Top 50 players, Stat Priority / Optimal Secondary Stats, Talents, BiS Gear, Enchants, Gems, Embellishments
- An embedded WASM hydration loader (interactive widgets only — not needed for the data above)

### What a Fetch Returns for Meta Pages

**Meta ranking pages (`/meta/{role}/{mode}`) return actual data.** Fetching `https://murlok.io/meta/dps/m+` returns the full ranked list of all specs with their relative positioning.

## Extraction Strategy

### 1. Fetch the Spec Page Directly (primary path)

Fetch via `WebFetch` or `curl -sL`, then extract Top 50 players, stat priority, BiS gear, talents, enchants, gems, and embellishments from the returned HTML. Always also give the user the direct URL.

### 2. Fetch Meta Rankings When Relevant

If the user asks about which specs are best, fetch the meta page:
- `https://murlok.io/meta/dps/m+`
- `https://murlok.io/meta/healer/m+`
- `https://murlok.io/meta/tank/m+`

### 3. Supplement with Archon Data (fallback only)

Only if a fetch returns incomplete/skeleton content or fails, supplement with data from Archon:
- Archon covers talent builds, stat priorities, and tier lists
- Use the `/archon` skill if available, or fetch Archon pages directly
- Note the data source difference to the user: Archon aggregates top parses, Murlok tracks top players by score

## When Murlok Adds Unique Value Over Archon

Murlok offers data that Archon does not:

- **Actual equipped gear** — real items worn by top players, not just what parses well
- **Embellishment choices** — crafted embellishment usage from top players
- **Racial distribution** — which races top players are running
- **M+ player data by score** — ranked by overall M+ score, not by individual dungeon parses
- **PvP builds** — Solo Shuffle, Arena, RBG builds (Archon focuses on PvE)
- **Gem and enchant specifics** — exact choices from top-performing players

For these data points, direct fetch of the pre-rendered HTML is the primary path (verified 2026-12-14); always also provide the Murlok URL. Interactive WASM widgets may still need a real browser, but the build data above does not.
