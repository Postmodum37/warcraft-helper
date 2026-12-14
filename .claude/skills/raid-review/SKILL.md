---
name: raid-review
description: Analyze a WarcraftLogs raid report and provide mechanic-focused improvement feedback with video/guide resources. Use when the user says "raid review", "review this raid", "analyze this log for improvement", or invokes /raid-review with a WarcraftLogs URL. Do NOT activate on general WarcraftLogs questions — those are handled by the warcraftlogs skill.
---

# Raid Review Skill

Analyze a WarcraftLogs raid report and produce actionable improvement feedback for raiders. Identifies mechanic failures, flags underperformance, and finds relevant video guides and community resources.

## Dependencies

Before starting, verify access to:
- `.claude/skills/warcraftlogs/scripts/wcl.sh` — API query execution (or `${CLAUDE_SKILL_DIR}/../warcraftlogs/scripts/wcl.sh` in Claude Code)
- `.claude/skills/warcraftlogs/references/queries.md` — query templates
- Read `.claude/skills/raid-review/references/analysis-guide.md` — analytical framework
- Read `.claude/skills/raid-review/references/resource-sources.md` — resource discovery strategy

## Pipeline

### Step 1: Extract Report Code

Extract the report code from the WarcraftLogs URL:
- `https://www.warcraftlogs.com/reports/ABC123` → code is `ABC123`
- `https://www.warcraftlogs.com/reports/ABC123#fight=5` → code is `ABC123` (ignore fragment)

If no URL is provided, ask the user for one.

### Step 2: Check Rate Limit

Run query template #14 (rate limit check) via `.claude/skills/warcraftlogs/scripts/wcl.sh`:

```
.claude/skills/warcraftlogs/scripts/wcl.sh '{ rateLimitData { limitPerHour pointsSpentThisHour pointsResetIn currentRequest databaseLimitPerHour databasePointsSpentThisHour userHasRemainingPoints userPointsResetIn } }'
```

Estimate the query budget for this report from measured live API point costs, not raw query counts:

- ~1 pt per table subquery
- ~0.25 pt per plain events subquery
- ~20–30 pts for 6 pulls of `Deaths` events + narrow-window (`<=30s`) `includeResources: true` lethal sequences
- Example real budget: a full 36-pull progression audit + 6 detailed event-level timelines costs ~98 pts out of 3,600/hr (~2.7% of the hourly quota)

Compare this estimate against remaining API points (`limitPerHour` / `pointsSpentThisHour`). If insufficient, warn the user and suggest waiting or prioritizing wipe fights only.

**Batching:** Use GraphQL alias batching — batch per-fight tables/events into fewer HTTP requests (see Step 4). Do NOT batch a multi-fight aggregate `Deaths` table for full-night death totals: it silently caps around `~200` entries and truncates. Use per-fight alias batching (template #6) for complete death accounting (see Step 4a).

### Step 3: Report Overview

Run a combined query for report overview + master data (saves API points):

```graphql
{
  reportData {
    report(code: "$CODE") {
      title
      startTime
      endTime
      zone { name }
      guild { name }
      masterData(translate: true) {
        players: actors(type: "Player") {
          id
          name
          subType
          server
        }
        npcs: actors(type: "NPC") {
          id
          gameID
          name
          subType
        }
      }
      fights(killType: Encounters) {
        id
        encounterID
        name
        kill
        startTime
        endTime
        difficulty
        size
        bossPercentage
        fightPercentage
      }
    }
  }
}
```

Execute via: `.claude/skills/warcraftlogs/scripts/wcl.sh '<query>'`

From the response, build:
- **Player roster:** name, spec (subType), ID mapping
- **Boss/NPC map:** `id` → boss/add name (`npcs: actors(type: "NPC")`), so boss/add `killerID` / `sourceID` / `sourceInstance` map cleanly during event attribution
- **Fight list:** boss name, kill/wipe, duration, difficulty, fight ID
- **Per-pull HP% progression:** `bossPercentage` is boss HP **remaining** at wipe (e.g., `65.38` = 65.38% remaining) — the cheapest way to chart per-pull HP% progression; `fightPercentage` is WCL's overall fight progress remaining (including multi-phase/add adjustments)
- **Session summary:** total duration, kill count, wipe count, progression status

Handle errors:
- Null report → "This log appears to be private or the URL may be incorrect."
- No encounter fights → "This report doesn't contain any boss encounters."

### Step 4: Analyze Fights

For each boss encounter (prioritize wipes first, then messy kills, then clean kills last).

**Multiple kills of the same boss:** A report may contain re-kills (e.g., Normal then Heroic, or re-clears). Analyze each fight separately — they may be different difficulties. Group them in the boss summary output (e.g., "Nek'zali the Soulcoiler (Normal) — Kill (4:23)" and "Nek'zali the Soulcoiler (Heroic) — 3 wipes").

**4a. Deaths query** — query template #6 (per-fight; see truncation warning below):
```graphql
{
  reportData {
    report(code: "$CODE") {
      table(dataType: Deaths, fightIDs: [$FIGHT_ID])
    }
  }
}
```

Deaths-table caveats:

- **Multi-fight aggregate truncation:** an aggregate `table(dataType: Deaths)` across many fights silently caps at `~200` entries (e.g., returning only Fights 1–11 of a 36-pull report) and produces huge payloads. Do NOT rely on it for full-night death totals — use per-fight GraphQL alias batching (template #6) for complete death accounting.
- **`damage.abilities[0]` is not the killing blow:** the Deaths table's `damage.abilities[0]` is the largest **window** damage, NOT the guaranteed killing blow. Before attributing a killing blow, confirm it via `Deaths` **events** (`killingAbilityGameID`, `killerID`, `sourceInstance`, millisecond `timestamp`) — see 4d.

**4b. Damage taken query** — query template #5 with DamageTaken:
```graphql
{
  reportData {
    report(code: "$CODE") {
      table(dataType: DamageTaken, fightIDs: [$FIGHT_ID], hostilityType: Friendlies)
    }
  }
}
```

**4c. Rankings query** — query template #7 (only for kills, not wipes):
```graphql
{
  reportData {
    report(code: "$CODE") {
      rankings(encounterID: $ENCOUNTER_ID, difficulty: $DIFFICULTY)
    }
  }
}
```

**Combine queries where possible** using GraphQL aliases to save API points:
```graphql
{
  reportData {
    report(code: "$CODE") {
      deaths: table(dataType: Deaths, fightIDs: [$FIGHT_ID])
      damageTaken: table(dataType: DamageTaken, fightIDs: [$FIGHT_ID], hostilityType: Friendlies)
    }
  }
}
```

**4d. Event-Window Forensics — Lethal Sequences** — query template #17. Promote targeted event-level forensics for key wipes, disputed/ambiguous deaths, and repeated early deaths (not for every death):

- Confirm exact `killingAbilityGameID`, `killerID`, `sourceInstance`, and ms `timestamp` via `events(dataType: Deaths)`.
- Pull unfiltered narrow-window (`<=30s`) `DamageTaken` with `includeResources: true` — paginate with `nextPageTimestamp`, filter client-side by `targetID` — plus target-filtered `Healing` (`includeResources: true`) and source-filtered player `Casts`.

```graphql
{
  reportData {
    report(code: "$CODE") {
      deaths: events(dataType: Deaths, fightIDs: [$FIGHT_ID], limit: 100) {
        data
        nextPageTimestamp
      }
      damageTaken: events(dataType: DamageTaken, fightIDs: [$FIGHT_ID], startTime: $START, endTime: $END, limit: 1000, includeResources: true) {
        data
        nextPageTimestamp
      }
      healing: events(dataType: Healing, fightIDs: [$FIGHT_ID], targetID: $PLAYER_ID, startTime: $START, endTime: $END, limit: 1000, includeResources: true) {
        data
        nextPageTimestamp
      }
      casts: events(dataType: Casts, fightIDs: [$FIGHT_ID], sourceID: $PLAYER_ID, startTime: $START, endTime: $END, limit: 500) {
        data
        nextPageTimestamp
      }
    }
  }
}
```

- **WCL v2 filter gotcha (explicit):** NEVER use a `targetID` filter on `DamageTaken` / `Debuffs` / `Buffs` events — it returns self-only or empty results. NEVER use a `sourceID` filter on NPC actor IDs — it returns 0. Target-filtered `Healing` and source-filtered player `Casts` do work. Workaround for `DamageTaken`: unfiltered `<=30s` window + `nextPageTimestamp` pagination + client-side filtering by `targetID`.
- `includeResources: true` on events (template #9) adds `hitPoints`, `maxHitPoints`, `x`, `y`, `facing`, `absorb`, `classResources`, `buffs`, `sourceInstance` — HP trajectory, healing received, defensives active at the hit, and movement all come from here.

**4e. Dispels Census (optional, when mechanics involve dispels)** — query template #18. Read the nested `data.entries[0].entries[]` shape in `references/analysis-guide.md` ("Reading Dispels Data") for per-debuff `details[]` / `missedCasts[]` aggregation.

**Attribution discipline:** Apply the **Proven vs. Unprovable from WCL Logs** checklist in `references/analysis-guide.md` before writing a death attribution. Reports must never overclaim positioning intent or cooldown availability outside sampled windows — label those as hypotheses, not fact (see Step 4d and the analysis guide).

For each fight, apply the analysis framework from `references/analysis-guide.md`:
- Identify deaths and their causes
- Find avoidable damage outliers (>2x raid average for an ability)
- Compare kill durations for the same boss — flag kills >30% slower than the fastest (uses fight start/end from Step 3, no extra queries)
- For wipes, perform cascade analysis (first death → trigger → cascade → wipe)
- For kills, note rankings data for underperformance detection

**API budget management:**
- If the report has >10 encounter fights, prioritize: all wipes first, then kills with deaths, skip clean one-shot kills
- Combine deaths + damage taken in a single query per fight using aliases; batch per-fight tables/events into fewer HTTP requests
- NEVER rely on a multi-fight aggregate `Deaths` table for full-night totals — it silently caps at `~200` entries; use per-fight alias batching (template #6)
- Measured costs: ~1 pt per table subquery, ~0.25 pt per plain events subquery, ~20–30 pts for 6 pulls of `Deaths` events + narrow-window (`<=30s`) `includeResources: true` lethal sequences; a full 36-pull progression audit + 6 detailed event-level timelines costs ~98 pts out of 3,600/hr (~2.7%)
- Rankings only for kills (wipes don't generate rankings)

### Step 5: Build Player Profiles

Aggregate across all analyzed fights per player:
- Total deaths and causes (grouped by ability name)
- Abilities where they are a damage-taken outlier
- Parse percentiles across kills (from rankings data)
- Fights attended (for partial attendance tracking)

Apply underperformance flag logic from `references/analysis-guide.md`:
- Flag only if consistently gray (<25th percentile) AND has mechanical issues

### Step 6: Discover Resources

For each unique mechanic problem identified (e.g., avoidable damage from a named mechanic on Kith'ix):
1. Read `.claude/skills/raid-review/references/resource-sources.md` for search strategy
2. Use `WebSearch` or your agent's web search tool with the query patterns described there
3. Pick 1-2 best resources per mechanic (prefer visual content)
4. If no specific resource found, fall back to general boss guide

Group resources by mechanic (not by player) to avoid redundant searches — multiple players failing the same mechanic share the same resource links.

### Step 7: Output — Raid Overview (automatic)

Print the raid overview immediately. Format:

```
== RAID REVIEW: [Difficulty] [Raid Name] — [Date] ==
[X] players | [Duration] | [X/Y] [Difficulty] ([wipe count]x wipes on [boss])

--- BOSS SUMMARY ---
[For each boss, one line:]
[Boss Name] ([Difficulty]) — [Kill/Wipe] ([Duration or wipe count])
  [If notable issues: brief description]

--- RAID-WIDE ISSUES ---
[Ranked by wipe impact, max 5:]
1. [Mechanic] ([Boss]) — [impact description]
   Resource: [URL]

--- TOP 3 PRIORITIES FOR NEXT RAID ---
1. [Priority with brief action item]
2. [Priority with brief action item]
3. [Priority with brief action item]

---
What would you like to dig into?
- "Show [boss name] breakdown" — detailed fight analysis
- "Show [player name]'s report" — individual improvement feedback
- "Show all player reports" — everyone's feedback
- "What should we focus on?" — distilled priorities
```

### Step 8: Output — Interactive Drill-Down (on request)

**Boss breakdown** (when user asks about a specific boss):
- Per-pull timeline if multiple wipes, including per-pull `bossPercentage` progression (boss HP remaining at each wipe)
- Deaths per pull with causes
- Optional lethal-sequence event timelines (template #17) for key wipes: HP trajectory, healing received, defensives active, `x`/`y` movement over the `<=30s` window
- Wipe cascade analysis
- Damage taken outliers for that fight
- Relevant resources

**Player report** (when user asks about a specific player):
```
--- [Player Name] ([Spec] [Class]) ---
Attended: [X/Y] fights

Mechanic Issues:
1. [Ability name] ([Boss]) — died [X] times
   What to do: [Brief actionable tip]
   Resource: [URL with description]

2. [Ability name] ([Boss]) — [damage outlier / other issue]
   What to do: [Brief actionable tip]
   Resource: [URL with description]

[If underperformance flag:]
Note: Parses are averaging in the [color] range ([X]th percentile).
Combined with the mechanic issues above, focusing on survival first
will naturally improve your numbers.
```

Keep to 2-3 action items max per player. Tone: constructive, action-oriented, resources as help not homework.

**All player reports** (when user asks for everyone):
- Print each player's report sequentially using the format above
- Order by: most issues first, clean players last
- Skip players with no notable issues (mention them at the end: "No major issues identified for: [names]")

## Error Handling

- **Null report:** "This log appears to be private or the URL may be incorrect. Check that the report is set to public or unlisted on WarcraftLogs."
- **No encounters:** "This report doesn't contain any boss encounters — it may be a trash-only or M+ log."
- **API rate limit exceeded:** "Rate limit reached. [X] points remaining, resets in [Y] minutes. Try again after the reset."
- **Token/credential error:** "WarcraftLogs API credentials not found. Check that WCL_CLIENT_ID and WCL_CLIENT_SECRET are set in .claude/skills/warcraftlogs/.env"
- **Partial data:** If some queries fail, analyze what you can and note what was skipped.
- **Partial raids:** If the report contains fewer bosses than a full clear, analyze what's there without commenting on missing bosses. The logger may have joined late, crashed, or the raid may have been split across reports.
