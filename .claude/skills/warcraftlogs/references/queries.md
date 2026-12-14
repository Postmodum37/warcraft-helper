# WarcraftLogs Query Templates

Ready-to-use GraphQL queries. Replace placeholders `$NAME`, `$SERVER`, `$REGION`, etc. with actual values.

---

## 1. Character Zone Rankings (overall raid/M+ performance)

```graphql
{
  characterData {
    character(name: "$NAME", serverSlug: "$SERVER", serverRegion: "$REGION") {
      name
      classID
      zoneRankings(zoneID: $ZONE_ID, difficulty: $DIFFICULTY, metric: $METRIC)
    }
  }
}
```

**Common uses:**
- Raid overview: `zoneID: 53, difficulty: 5, metric: dps` (Mythic The Venomous Abyss DPS)
- M+ scores: `zoneID: 55, metric: playerscore` (Midnight Mythic+ Season 2)
- Healer rankings: `metric: hps, role: Healer`

---

## 2. Character Encounter Rankings (specific boss parses)

```graphql
{
  characterData {
    character(name: "$NAME", serverSlug: "$SERVER", serverRegion: "$REGION") {
      name
      classID
      encounterRankings(encounterID: $ENCOUNTER_ID, difficulty: $DIFFICULTY, metric: $METRIC)
    }
  }
}
```

**Common uses:**
- Boss parse: `encounterID: 3470, difficulty: 5, metric: dps` (Mythic Nek'zali the Soulcoiler DPS)
- With spec filter: add `specName: "Retribution"`
- Historical: add `timeframe: Historical`

---

## 3. Character Recent Reports

```graphql
{
  characterData {
    character(name: "$NAME", serverSlug: "$SERVER", serverRegion: "$REGION") {
      name
      recentReports(limit: 10) {
        data {
          code
          title
          startTime
          endTime
          zone { name }
          guild { name }
        }
      }
    }
  }
}
```

---

## 4. Report Overview (fights summary)

```graphql
{
  reportData {
    report(code: "$CODE") {
      title
      startTime
      endTime
      zone { name }
      guild { name }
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

**Wipe depth:** `bossPercentage` is boss HP **remaining** at wipe (e.g. `65.38` = 65.38% remaining — lower = a deeper pull). `fightPercentage` is WCL's overall fight progress remaining (includes multi-phase/add adjustments, so it can differ from `bossPercentage`). Reading `bossPercentage` off this overview is the cheapest way to chart per-pull HP% progression — no extra queries.

---

## 5. Report Damage/Healing Table

```graphql
{
  reportData {
    report(code: "$CODE") {
      table(dataType: $DATA_TYPE, fightIDs: [$FIGHT_ID], hostilityType: Friendlies)
    }
  }
}
```

**dataType values:** `DamageDone`, `Healing`, `DamageTaken`, `Casts`, `Summary`, `Dispels`

`Dispels` has a nested `data.entries[0].entries[]` shape — see #18 for the shape and a parsing snippet.

For all kills of a specific boss:
```graphql
{
  reportData {
    report(code: "$CODE") {
      table(dataType: DamageDone, encounterID: $ENCOUNTER_ID, killType: Kills)
    }
  }
}
```

---

## 6. Report Deaths Analysis

```graphql
{
  reportData {
    report(code: "$CODE") {
      table(dataType: Deaths, fightIDs: [$FIGHT_ID])
    }
  }
}
```

**Multi-pull warning:** a multi-fight aggregate `Deaths` table silently caps around ~200 entries (live: a 36-pull Mythic report returned only Fights 1–11) and produces a huge payload. For complete death accounting across many pulls, batch per-fight aliases:

```graphql
{
  reportData {
    report(code: "$CODE") {
      f1: table(dataType: Deaths, fightIDs: [1])
      f2: table(dataType: Deaths, fightIDs: [2])
      f3: table(dataType: Deaths, fightIDs: [3])
    }
  }
}
```

**Killing blow caveat:** Deaths table entries (`data.entries[]`) contain `damage.abilities[]`, `events[]`, `overkill`, `killingBlow`, etc. — but `damage.abilities[0]` is the largest **window** damage, NOT guaranteed to be the killing blow. Confirm the killing blow via `events(dataType: Deaths)` (template #17): `killingAbilityGameID` / `killerID`.

---

## 7. Report Rankings (how each player parsed)

```graphql
{
  reportData {
    report(code: "$CODE") {
      rankings(encounterID: $ENCOUNTER_ID, difficulty: $DIFFICULTY)
    }
  }
}
```

---

## 8. Report Player Details (specs, talents, gear)

```graphql
{
  reportData {
    report(code: "$CODE") {
      playerDetails(fightIDs: [$FIGHT_ID])
    }
  }
}
```

---

## 9. Report Events (detailed combat log)

```graphql
{
  reportData {
    report(code: "$CODE") {
      events(dataType: $DATA_TYPE, fightIDs: [$FIGHT_ID], startTime: $START, endTime: $END, limit: 500, includeResources: true) {
        data
        nextPageTimestamp
      }
    }
  }
}
```

Paginate by using `nextPageTimestamp` as the next `startTime`.

`includeResources: true` (optional) adds resource and positional fields to events — `hitPoints`, `maxHitPoints`, `x`, `y`, `facing`, `absorb`, `classResources`, `buffs` (dot-delimited spell IDs), `resourceActor`, and `sourceInstance` on multi-instance add events. Plain events omit `hitPoints` and `x`/`y`; some 0-damage / fully-absorbed events may still omit resource fields. Omit it when you only need ability/amount/timestamps.

**`sourceID` / `targetID` filter gotcha (live-verified on WCL v2):**
- `targetID`-filtered `DamageTaken`, `Debuffs`, and `Buffs` events return **self-only or empty** results (live example: only 5 self `Stretch Time` events vs 61 unfiltered hits including the Blightscale Viper killing blows).
- `sourceID` filtering on NPC actor IDs (e.g. Blightscale Viper) returns `0` events.
- Target-filtered `Healing` (`targetID: $PLAYER_ID`) and source-filtered player `Casts` (`sourceID: $PLAYER_ID`) DO work.
- Mandatory workaround: omit `targetID` / NPC `sourceID`, query a narrow time window (`<=30s`), paginate via `nextPageTimestamp`, and filter client-side by `targetID` / `sourceID`. Never treat an empty `targetID`-filtered `DamageTaken`/`Debuffs`/`Buffs` query as "zero damage / zero debuffs". Full recipe: #17.

---

## 10. Guild Progression

```graphql
{
  guildData {
    guild(name: "$GUILD", serverSlug: "$SERVER", serverRegion: "$REGION") {
      name
      id
      faction { name }
      server { slug region { slug } }
      zoneRanking(zoneId: $ZONE_ID) {
        progress {
          worldRank { number percentile color }
          regionRank { number }
          serverRank { number }
        }
        speed {
          worldRank { number }
          regionRank { number }
        }
        completeRaidSpeed {
          worldRank { number }
          regionRank { number }
        }
      }
    }
  }
}
```

---

## 11. Guild Attendance

```graphql
{
  guildData {
    guild(name: "$GUILD", serverSlug: "$SERVER", serverRegion: "$REGION") {
      name
      attendance(zoneID: $ZONE_ID, limit: 25) {
        data {
          code
          startTime
          zone { name }
          players { name presence }
        }
        has_more_pages
        current_page
      }
    }
  }
}
```

---

## 12. Guild Reports

```graphql
{
  reportData {
    reports(guildName: "$GUILD", guildServerSlug: "$SERVER", guildServerRegion: "$REGION", zoneID: $ZONE_ID, limit: 10) {
      data {
        code
        title
        startTime
        endTime
        zone { name }
      }
      has_more_pages
    }
  }
}
```

---

## 13. World Data — Zones & Encounters

```graphql
{
  worldData {
    zones(expansion_id: $EXPANSION_ID) {
      id
      name
    }
  }
}
```

```graphql
{
  worldData {
    zone(id: $ZONE_ID) {
      name
      encounters { id name }
    }
  }
}
```

---

## 14. Rate Limit Check

```graphql
{
  rateLimitData {
    limitPerHour
    pointsSpentThisHour
    pointsResetIn
    currentRequest
    databaseLimitPerHour
    databasePointsSpentThisHour
    userHasRemainingPoints
    userPointsResetIn
  }
}
```

---

## 15. Multi-Character Comparison

Use GraphQL aliases to compare multiple characters in one query:

```graphql
{
  characterData {
    char1: character(name: "$NAME1", serverSlug: "$SERVER1", serverRegion: "$REGION1") {
      name
      classID
      zoneRankings(zoneID: $ZONE_ID, difficulty: $DIFFICULTY)
    }
    char2: character(name: "$NAME2", serverSlug: "$SERVER2", serverRegion: "$REGION2") {
      name
      classID
      zoneRankings(zoneID: $ZONE_ID, difficulty: $DIFFICULTY)
    }
  }
}
```

---

## 16. Report with Master Data (player + NPC actors)

Useful first step when analyzing a report — get players AND NPCs with their IDs for event attribution and targeted queries:

```graphql
{
  reportData {
    report(code: "$CODE") {
      title
      zone { name }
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
        name
        kill
        difficulty
        bossPercentage
        fightPercentage
      }
    }
  }
}
```

`npcs: actors(type: "NPC")` maps `killerID` / `sourceID` / `sourceInstance` to boss/add names (plus `Environment`, id `-1`) when attributing events — see #17. `bossPercentage` / `fightPercentage` on fights match template #4 (wipe depth per pull).

---

## 17. Event-Level Lethal-Sequence Attribution

Copy-ready recipe for "what exactly killed this player, and what was happening in their last ~15s" (e.g. Mythic Ula'tek Blightscale Viper killing blows).

**Step 1 — Deaths events: exact killing blow, killer, and timestamp.**

```graphql
{
  reportData {
    report(code: "$CODE") {
      deaths: events(dataType: Deaths, fightIDs: [$FIGHT_ID], limit: 100) {
        data
        nextPageTimestamp
      }
    }
  }
}
```

From each death event take `killingAbilityGameID`, `killerID`, `targetID`, `sourceInstance` (for multi-instance adds), and millisecond `timestamp`; map `killerID` / `sourceID` to boss/add names via `npcs: actors(type: "NPC")` (#16).

**Step 2 — narrow-window context around one death (`deathTimestamp - 15000` to `deathTimestamp + 500`).**

Do NOT put `targetID` on `damageTaken` — target-filtered `DamageTaken`/`Debuffs`/`Buffs` returns self-only or empty results (#9 gotcha). Leave it unfiltered and match `targetID` client-side. Target-filtered `healing` and player source-filtered `casts` DO work.

```graphql
{
  reportData {
    report(code: "$CODE") {
      damageTaken: events(dataType: DamageTaken, fightIDs: [$FIGHT_ID], startTime: $DEATH_TS_MINUS_15S, endTime: $DEATH_TS_PLUS_500, includeResources: true, limit: 1000) {
        data
        nextPageTimestamp
      }
      healing: events(dataType: Healing, fightIDs: [$FIGHT_ID], targetID: $PLAYER_ID, startTime: $DEATH_TS_MINUS_15S, endTime: $DEATH_TS_PLUS_500, includeResources: true, limit: 1000) {
        data
        nextPageTimestamp
      }
      casts: events(dataType: Casts, fightIDs: [$FIGHT_ID], sourceID: $PLAYER_ID, startTime: $DEATH_TS_MINUS_15S, endTime: $DEATH_TS_PLUS_500, limit: 500) {
        data
        nextPageTimestamp
      }
    }
  }
}
```

Keep windows `<=30s`, paginate with `nextPageTimestamp`, and filter `damageTaken.data` client-side by `targetID`. `includeResources: true` adds `hitPoints`/`maxHitPoints` (HP at each hit), `x`/`y`/`facing`, `absorb`, `classResources`, `buffs`, `resourceActor`, and `sourceInstance` on multi-instance add events — the pre-death HP trajectory plus incoming damage/healing is what turns a killing blow into an attributable lethal sequence.

---

## 18. Report Dispels Table (nested shape)

```graphql
{
  reportData {
    report(code: "$CODE") {
      table(dataType: Dispels, fightIDs: [$FIGHT_ID])
    }
  }
}
```

For a multi-pull dispel census, batch per-fight aliases: `f1: table(dataType: Dispels, fightIDs: [1])`, `f2: table(dataType: Dispels, fightIDs: [2])`, …

**Verified nested shape:** the Dispels table is NOT a flat `data.entries[]` list — it nests as `data.entries[0].entries[]`, where each inner entry is one dispelled debuff with `name`, `guid`, `spellsBegun`, `spellsInterrupted`, per-player dispeller `details[]` (`name`, `id`, `total`, `actors[]`, `abilities[]`), and optional `missedCasts[]` (each item is an undispelled debuff instance with source NPC `name`, `timestamp`, and `target: { name, id }`).

Aggregate per-player dispels and missed casts (accepts either a full `wcl.sh` response or a bare `table` payload, handles string-encoded scalars and empty `data.entries`):

```python
import json, sys

# Input: full wcl.sh JSON response OR bare Dispels table payload.
payload = json.load(sys.stdin)
while isinstance(payload, str):
    payload = json.loads(payload)
table = payload.get("data", {}).get("reportData", {}).get("report", {}).get("table", payload)
while isinstance(table, str):
    table = json.loads(table)

dispels, missed_by_debuff, missed_targets = {}, {}, {}
rows = table.get("data", {}).get("entries", [])
for debuff in (rows[0].get("entries", []) if rows else []):
    for d in debuff.get("details", []):
        dispels[d["name"]] = dispels.get(d["name"], 0) + d.get("total", 0)
    missed = debuff.get("missedCasts", [])
    if missed:
        missed_by_debuff[debuff["name"]] = missed_by_debuff.get(debuff["name"], 0) + len(missed)
        for mc in missed:
            target = (mc.get("target") or {}).get("name") or mc.get("name", "unknown")
            missed_targets[target] = missed_targets.get(target, 0) + 1
print(json.dumps({"dispels": dispels, "missedByDebuff": missed_by_debuff, "missedTargets": missed_targets}, indent=2))
```

---

## Tips

- **Combine queries** to save API points: fetch character + zone data in one request using GraphQL aliases
- **Filter fights**: use `killType: Kills` to only see kills, `killType: Wipes` for wipes
- **Fight IDs**: get from the `fights` field first, then use specific `fightIDs` for tables/events
- **Player IDs**: get from `masterData.actors`, then use `sourceID`/`targetID` to filter tables/events
- **Pagination**: events are paginated — use `nextPageTimestamp` as the next query's `startTime`
- **M+ note**: for M+ dungeon rankings, use `metric: playerscore` with `zoneID` for the M+ season zone
- **`metric:` MUST be unquoted**: `metric: dps`, `metric: hps`, `metric: playerscore` — never `"dps"` (GraphQL enum, not a string)
- **`reportData.reports(...)`**: accepts both `guildID: Int` and `guildName` / `guildServerSlug` / `guildServerRegion`
- **Pagination casing**: GraphQL paginators (`reports`, `attendance`, `recentReports`, `members`) use snake_case (`has_more_pages`, `current_page`, `last_page`, `per_page`); JSON-scalar `characterRankings` payloads use camelCase (`hasMorePages`)
- **Fresh IDs**: when a season turns over, look up zones/encounters dynamically — `worldData { zones(expansion_id: 7) { id name } }`, `worldData { zone(id: $ID) { encounters { id name } } }` — instead of trusting copied IDs (canonical S2 tables: `schema.md`)
- **Event filter gotcha**: omit `targetID` on `DamageTaken`/`Debuffs`/`Buffs` events (self-only or empty results) and `sourceID` on NPC actor IDs (0 events) — use a narrow window plus client-side filtering instead (#9, #17). Target-filtered `Healing` and player source-filtered `Casts` work fine.
- **Aggregate Deaths tables** silently cap around ~200 entries — batch per-fight aliases for multi-pull reports (#6)
