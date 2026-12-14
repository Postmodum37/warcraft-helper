# WarcraftLogs v2 API — Schema Reference

API endpoint: `https://www.warcraftlogs.com/api/v2/client`
Auth: OAuth 2.0 client credentials (handled by `wcl.sh`)
Rate limit: 3600 points/hour (check via `rateLimitData`)

---

## Root Query Fields

| Field | Description |
|-------|-------------|
| `characterData` | Character lookups (rankings, reports) |
| `reportData` | Report lookups (fights, events, tables, rankings) |
| `guildData` | Guild lookups (attendance, members, progression) |
| `worldData` | Static data (zones, encounters, expansions, servers) |
| `gameData` | Game data (classes, abilities, items) |
| `rateLimitData` | API rate limit status |
| `progressRaceData` | World-first race (only active during races) |

---

## Difficulty Values

| Value | Difficulty |
|-------|-----------|
| 1 | LFR |
| 3 | Normal |
| 4 | Heroic |
| 5 | Mythic |
| 10 | Mythic+ (dungeons) |

---

## WoW-Relevant Metrics

For `encounterRankings` / `zoneRankings` / report `rankings`:

| Metric | Description | Use For |
|--------|-------------|---------|
| `default` | Auto-pick based on role | General |
| `dps` | Damage per second | DPS rankings |
| `hps` | Healing per second | Healer rankings |
| `bossdps` | Boss-only DPS | Boss damage focus |
| `wdps` | Weighted DPS (removes pad, rewards priority) | Accurate DPS ranking |
| `tankhps` | HPS to tanks | Tank healer focus |
| `playerscore` | M+ score / dungeon score | M+ rankings |
| `playerspeed` | Speed ranking | Speed kills |

For `zoneRankings` on M+ zones, also available:
| `points_and_damage` | Score + DPS throughput | M+ DPS combined |
| `points_and_healing` | Score + HPS throughput | M+ healer combined |

---

## Enums

### RoleType
`Any`, `DPS`, `Healer`, `Tank`

### RankingCompareType
- `Rankings` — compare against rankings (best per character)
- `Parses` — compare against all parses in a 2-week window

### RankingTimeframeType
- `Today` — current rankings
- `Historical` — all-time historical

### KillType (for report fights/events/tables)
`All`, `Encounters`, `Kills`, `Trash`, `Wipes`

### TableDataType / GraphDataType
`Summary`, `Buffs`, `Casts`, `DamageDone`, `DamageTaken`, `Deaths`, `Debuffs`, `Dispels`, `Healing`, `Interrupts`, `Resources`, `Summons`, `Survivability`, `Threat`

### EventDataType
`All`, `Buffs`, `Casts`, `CombatantInfo`, `DamageDone`, `DamageTaken`, `Deaths`, `Debuffs`, `Dispels`, `Healing`, `Interrupts`, `Resources`, `Summons`, `Threat` — note `EventDataType` includes `All` and `CombatantInfo`, and does NOT have `Summary` or `Survivability`.

### Metric arguments
`metric:` arguments MUST be unquoted GraphQL enums (e.g. `metric: dps`, `metric: hps`, `metric: playerscore` — NOT `"dps"`).

### ViewType (for tables/graphs)
`Default`, `Ability`, `Source`, `Target`

### HostilityType
`Friendlies`, `Enemies`

---

## Current Zone & Encounter IDs (Midnight — Expansion 7)

Canonical S2 tables live here (verified live 2026-12-14). When a new season/tier lands, re-derive dynamically: `worldData { zones(expansion_id: 7) { id name } }` and `worldData { zone(id: $ID) { encounters { id name } } }` — never trust a stale copied table.

### The Venomous Abyss (Zone 53) — Current Raid (S2)
Difficulties: `3` Normal, `4` Heroic, `5` Mythic.
| ID | Boss |
|----|------|
| 3470 | Nek'zali the Soulcoiler |
| 3445 | Entombed Sentinels |
| 3455 | Vashnik the Malignant |
| 3497 | The Lost Explorers |
| 3420 | Sszorak |
| 3421 | The Twin Fangs |
| 3429 | The Coiled Altar |
| 3492 | Ula'tek |
| 3379 | Nymrissa Wavecaller |
| 3513 | Kith'ix |

### Mythic+ Season 2 (Zone 55) — Current M+ Season (S2)
| ID | Dungeon |
|----|---------|
| 12993 | Altar of Fangs |
| 12825 | Den of Nalorakk |
| 61762 | Kings' Rest |
| 12813 | Murder Row |
| 112521 | Ruby Life Pools |
| 61877 | Temple of Sethraliss |
| 12859 | The Blinding Vale |
| 12923 | Voidscar Arena |

### Previous Midnight tiers (historical reference only)
- VS / DR / MQD (Zone 46) — Midnight Season 1 raid.
- Mythic+ Season 1 (Zone 47) — Midnight Season 1 dungeon season. Historical fixes: MN1 `blizzard_season_id: 17`; Algeth'ar Academy timer 31m 00s (`1860s`); Seat of the Triumvirate timer 34m 00s (`2040s`).

## Previous Expansion Zones (The War Within — Expansion 6)

- Liberation of Undermine (Zone 42)
- Nerub-ar Palace (Zone 38)
- Manaforge Omega (Zone 44)
- Blackrock Depths (Zone 40)
- Mythic+ Season 3 (Zone 45)
- Mythic+ Season 2 (Zone 43)
- Mythic+ Season 1 (Zone 39)
- Delves (Zone 41)

### Expansions
| ID | Name |
|----|------|
| 7 | Midnight |
| 6 | The War Within |
| 5 | Dragonflight |
| 4 | Shadowlands |
| 3 | Battle for Azeroth |
| 2 | Legion |
| 1 | Warlords of Draenor |
| 0 | Mists of Pandaria |

---

## CharacterData

### character(name, serverSlug, serverRegion) or character(id)

Key fields:
- `name`, `classID`, `level`, `faction`, `server { slug region { slug } }`
- `encounterRankings(encounterID, difficulty, metric, specName, role, partition, timeframe, compare, size, byBracket, className)` → JSON
- `zoneRankings(zoneID, difficulty, metric, specName, role, partition, timeframe, compare, size, byBracket, className)` → JSON
- `recentReports(limit, page)` → paginated reports
- `guilds` → list of guilds
- `gameData(specID)` → cached gear/talent data (JSON)

### Server slugs
Server slugs are lowercase, hyphenated: `"illidan"`, `"area-52"`, `"tichondrius"`, `"stormrage"`, etc.
Regions: `"us"`, `"eu"`, `"kr"`, `"tw"`, `"cn"`

---

## ReportData

### report(code) — code is the alphanumeric string from the WCL URL

Key fields:
- `code`, `title`, `startTime`, `endTime`, `visibility`
- `guild { name server { slug } }`, `owner { name }`
- `zone { name id }`
- `fights(killType, difficulty, encounterID, fightIDs)` → list of ReportFight
  - ReportFight: `id`, `encounterID`, `name`, `kill`, `startTime`, `endTime`, `size`, `difficulty`, `bossPercentage`, `fightPercentage`
  - `bossPercentage` is boss HP **remaining** at wipe (e.g. `65.38` = 65.38% remaining — lower = a deeper pull). `fightPercentage` is WCL's overall fight progress remaining, including multi-phase/add adjustments, so it can differ from `bossPercentage`. Reading `bossPercentage` off `fights(killType: Encounters)` is the cheapest way to chart per-pull HP% progression — no extra queries.
- `masterData(translate)` → actors, abilities
  - `actors(type)` — type: `"Player"`, `"NPC"`, `"Pet"` → `id`, `gameID`, `name`, `server`, `subType`
  - For event attribution, fetch BOTH lists via aliases: `players: actors(type: "Player")` and `npcs: actors(type: "NPC")` — the NPC list maps `killerID` / `sourceID` / `sourceInstance` to boss/add names (plus `Environment`, id `-1`). See `queries.md` #16.
- `playerDetails(fightIDs, encounterID, difficulty, killType)` → JSON (specs, talents, gear per player)
- `table(dataType, fightIDs, encounterID, difficulty, startTime, endTime, sourceID, targetID, hostilityType, viewBy, killType, filterExpression)` → JSON
  - Deaths table caveat: multi-fight aggregate `Deaths` tables silently cap around ~200 entries (live: a 36-pull report returned only Fights 1–11) and produce huge payloads. For complete death accounting, batch per-fight aliases: `f1: table(dataType: Deaths, fightIDs: [1])`, `f2: table(dataType: Deaths, fightIDs: [2])`, …
  - Deaths table entries (`data.entries[]`) contain `damage.abilities[]`, `events[]`, `overkill`, `killingBlow`, etc. — but `damage.abilities[0]` is the largest **window** damage, NOT guaranteed to be the killing blow. Confirm via `events(dataType: Deaths)`: `killingAbilityGameID` / `killerID`.
  - Dispels table nested shape: `data.entries[0].entries[]`, each inner entry a dispelled debuff (`name`, `guid`, `spellsBegun`, `spellsInterrupted`, per-player `details[]`, optional `missedCasts[]`). Parsing snippet: `queries.md` #18.
- `events(dataType, fightIDs, encounterID, startTime, endTime, sourceID, targetID, limit, filterExpression, hostilityType, killType, includeResources)` → paginated events
  - `includeResources` (`Boolean`): with `true`, events gain resource and positional fields — `hitPoints`, `maxHitPoints`, `x`, `y`, `facing`, `absorb`, `classResources`, `buffs` (dot-delimited spell IDs), `resourceActor`, and `sourceInstance` on multi-instance add events. Plain events omit `hitPoints` and `x`/`y`; some 0-damage / fully-absorbed events may still omit resource fields.
  - Filter gotcha (live-verified on WCL v2): `targetID`-filtered `DamageTaken`, `Debuffs`, and `Buffs` events return **self-only or empty** results (live example: only 5 self `Stretch Time` events vs 61 unfiltered hits including the Blightscale Viper killing blows); `sourceID` filtering on NPC actor IDs (e.g. Blightscale Viper) returns `0` events. Target-filtered `Healing` (`targetID:` player) and source-filtered player `Casts` (`sourceID:` player) work properly. Mandatory workaround: omit `targetID` / NPC `sourceID`, use a narrow time window (`<=30s`), paginate via `nextPageTimestamp`, and filter client-side by `targetID` / `sourceID` — never treat an empty `targetID`-filtered `DamageTaken`/`Debuffs`/`Buffs` query as "zero damage / zero debuffs". Full recipe: `queries.md` #17.
- `graph(dataType, fightIDs, encounterID, startTime, endTime, sourceID, hostilityType, viewBy, killType)` → JSON
- `rankings(encounterID, fightIDs, difficulty, compare, playerMetric, timeframe)` → JSON
- `rankedCharacters` → list of Character
- `phases` → phase info for boss encounters

### Extracting report code from URLs
`https://www.warcraftlogs.com/reports/ABC123XYZ` → code is `ABC123XYZ`

---

## GuildData

### guild(name, serverSlug, serverRegion) or guild(id)

Key fields:
- `name`, `id`, `faction`, `server { slug region { slug } }`
- `description`, `competitionMode`, `stealthMode`
- `members(limit, page)` → paginated characters
- `attendance(zoneID, guildTagID, limit, page)` → paginated attendance data
- `tags` → list of GuildTag (raid teams)
- `zoneRanking(zoneId)` → GuildZoneRankings
  - `progress`, `speed`, `completeRaidSpeed` — each contains `worldRank`, `regionRank`, `serverRank`
  - Each rank: `number` (position), `percentile`, `color`

### reports (via reportData)
`reportData.reports(...)` accepts both `guildID: Int` AND `guildName` / `guildServerSlug` / `guildServerRegion`: `reportData { reports(guildName, guildServerSlug, guildServerRegion, zoneID, startTime, endTime, limit, page) }` or the same with `guildID` instead of the name/slug/region triple.

---

## WorldData

- `zones(expansion_id)` → list of zones
- `zone(id)` → zone with `encounters { id name }`
- `encounter(id)` → encounter details
- `expansions` → all expansions
- `expansion(id)` → single expansion with zones
- `regions` / `region(id)` → regions and subregions
- `server(id)` or `server(slug, region)` → server info

---

## Pagination

Paginated types use `limit` and `page` params. Casing differs by surface: GraphQL paginators (`reports`, `attendance`, `recentReports`, `members`) use snake_case (`has_more_pages`, `current_page`, `last_page`, `per_page`), whereas JSON-scalar `characterRankings` payloads use camelCase (`hasMorePages`). Response includes:
```json
{
  "data": [...],
  "total": 100,
  "per_page": 25,
  "current_page": 1,
  "last_page": 4,
  "has_more_pages": true
}
```

---

## Rate Limit

```graphql
{ rateLimitData { limitPerHour pointsSpentThisHour pointsResetIn currentRequest databaseLimitPerHour databasePointsSpentThisHour userHasRemainingPoints userPointsResetIn } }
```
`RateLimitData` fields: `limitPerHour`, `pointsSpentThisHour`, `pointsResetIn`, `currentRequest`, `databaseLimitPerHour`, `databasePointsSpentThisHour`, `userHasRemainingPoints`, `userPointsResetIn`.

Script note: `wcl.sh` exits non-zero on HTTP 200 GraphQL `errors[]`, stores OAuth tokens in `${XDG_STATE_HOME:-$HOME/.local/state}/warcraft-helper` (keyed by client ID hash), and handles `.env` cleanly.
- 3600 points/hour
- Different queries cost different points
- `encounterRankings` and `zoneRankings` are relatively expensive
- `worldData` lookups are cheap
- Cache results when possible to conserve points
