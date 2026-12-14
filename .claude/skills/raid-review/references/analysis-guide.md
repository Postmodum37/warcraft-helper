# Analysis Guide

Framework for interpreting WarcraftLogs data and identifying actionable improvement areas.

## Priority Order

Analyze and report problems in this order. Higher priority issues are mentioned first and get more detail.

1. **Wipe causes** — what killed the raid?
2. **Repeated mechanic deaths** — same player dying to same ability across pulls
3. **Avoidable damage outliers** — players taking far more avoidable damage than peers
4. **Role-specific failures** — detected indirectly through deaths/damage patterns
5. **Severe underperformance** — very low parses combined with mechanical issues

## Reading Deaths Data

The deaths table (`dataType: Deaths`, template #6) returns `data.entries[]` with:
- `name` — player who died
- `id` — player ID
- `damage.abilities[]` — damage abilities in the death window; `abilities[0]` is the largest **window** damage (see warning below)
- `events[]` — window events around the death
- `overkill`, `killingBlow` — table-level flags/values for the window

**Warning — `damage.abilities[0]` is NOT the killing blow.** It is the largest window damage, not guaranteed to be the killing blow. Live-verified proof: Pawstyi F21 table top was Rage `1.47M`, whereas the actual killing blow in `Deaths` **events** was Falling Debris `139k`. **Requirement:** Always confirm `killingAbilityGameID` / `killerID` (and `sourceInstance` for adds) via `events(dataType: Deaths)` before attributing a killing blow.

**Multi-fight aggregate truncation:** an aggregate `table(dataType: Deaths)` across many fights silently caps at `~200` entries (e.g., only Fights 1–11 of a 36-pull report) and produces huge payloads. Never rely on it for full-night death totals — use per-fight GraphQL alias batching (template #6) for complete death accounting.

**How to use:**
- Group deaths by ability name to find repeated mechanic failures
- The confirmed killing-blow ability name (from `Deaths` events) often reveals the mechanic (e.g., "Shadow Orb Explosion" = failed to soak/dodge orbs); the unconfirmed table top entry does not
- Count deaths per player per ability across all fights — 3+ deaths to the same ability is a clear pattern
- Deaths in the first 30 seconds of a pull are usually positioning errors
- Deaths in the last 15 seconds before a wipe are often cascade failures (less individually actionable)

## Reading Damage Taken Data

The damage taken table (`dataType: DamageTaken`) returns per-player totals with ability breakdowns.

**Identifying avoidable damage:**
- Use WoW knowledge to classify abilities. Common avoidable patterns:
  - Abilities with "soak", "dodge", "move", "spread", "stack" in their encounter journal descriptions
  - Abilities that hit some players but not all (if 12 players are in the fight but only 4 took damage from an ability, it's probably avoidable)
  - Ground effects, frontal cleaves, targeted circles
- Common unavoidable patterns:
  - Raid-wide pulses that hit everyone equally
  - Abilities where every player takes roughly the same damage
  - Tank-only mechanics (unavoidable for tanks, shouldn't hit others)

**Flagging outliers:**
- For a given avoidable ability, calculate the raid average damage taken
- Flag any player taking **>2x the raid average** for that ability
- Ignore players who took 0 damage (they may have been dead or not targeted)

## Reading Dispels Data

Template #18 (`table(dataType: Dispels)`) returns a nested shape: `data.entries[0].entries[]`. Each debuff entry contains:
- `name`, `guid`
- `spellsBegun`, `spellsInterrupted`
- `details[]` — per-dispeller player records: `name`, `id`, `total`, `actors[]`, `abilities[]`
- `missedCasts[]` — optional list of undispelled debuff instances (each item has source NPC `name`, `timestamp`, and affected `target: { name, id }`)

Compact aggregation snippet (`python3`, first try):

```python
import json, sys
doc = json.load(open(sys.argv[1]))
rows = doc["data"]["reportData"]["report"]["table"]["data"].get("entries", [])
entries = rows[0].get("entries", []) if rows else []
for d in entries:
    total = sum(x["total"] for x in d.get("details", []))
    missed = d.get("missedCasts", [])
    missed_targets = [(m.get("target") or {}).get("name", m.get("name", "?")) for m in missed]
    print(d["name"], d.get("guid"), "begun:", d.get("spellsBegun"),
          "interrupted:", d.get("spellsInterrupted"), "dispelled:", total,
          "missed:", len(missed), missed_targets)
    for x in d.get("details", []):
        print(" ", x["name"], x["total"])
```

## Reading Rankings Data

The rankings endpoint returns per-player parse percentiles for each encounter. The key field is `rankPercent` (overall percentile) — not `bracket` (which is the item level bracket).

**Percentile interpretation:**
- 99-100: gold (exceptional)
- 95-98: pink (excellent)
- 75-94: orange (great)
- 50-74: purple (good)
- 25-49: blue (average)
- 0-24: gray (below average)

**Underperformance flag:**
- Only flag if parse is **consistently gray (<25th percentile)** across multiple fights AND the player also has mechanical issues (deaths, high avoidable damage)
- A player with gray parses but zero deaths and low avoidable damage is probably undergeared or learning a new spec — not actionable via mechanic tips
- **Do NOT flag** minor parse differences (45th vs 55th is noise at Normal/Heroic)

## Fight Duration Analysis

Compare kill times for the same boss within the report (or across difficulties). Fight start/end times are already available from the overview query — no extra API calls needed.

**Flagging slow kills:**
- If the report has multiple kills of the same boss, compare durations. A kill that's >30% longer than the fastest kill may indicate deaths during the fight that were recovered from.
- For single kills, compare fight duration to the group's raid size and difficulty. A 10-minute Heroic fight for a boss that groups typically kill in 5-6 minutes suggests significant issues.
- Long kills often correlate with early deaths — cross-reference with deaths data to confirm.
- Note slow kills in the boss summary but don't over-emphasize unless it contributed to wipes on later bosses (fatigue, cooldown availability).

## Wipe Cascade Analysis

When analyzing a wipe:

1. **Find the first death(s)** — sort deaths by timestamp, look at the earliest
2. **Identify the trigger** — what ability caused the first death? Was it avoidable?
3. **Trace the cascade** — did losing a healer lead to the raid being unable to sustain through the next mechanic? Did losing DPS mean the boss hit an enrage or extra phase?
4. **Root cause attribution** — the wipe cause is the trigger event, not the final "everyone died" moment
5. **If >3 people die to the same ability simultaneously** — this is likely a raid-wide mechanic failure (missed soak, failed spread, wrong positioning), not an individual problem

## Event-Window Forensics

Use narrow-window (`<=30s`) lethal-sequence forensics (warcraftlogs template #17) for key wipes, disputed/ambiguous deaths, and repeated early deaths — targeted windows, not full-fight event dumps:

- Confirm `killingAbilityGameID`, `killerID`, `sourceInstance`, ms `timestamp` via `events(dataType: Deaths)`.
- Pull unfiltered `DamageTaken` with `includeResources: true` (`hitPoints`, `maxHitPoints`, `x`, `y`, `facing`, `absorb`, `classResources`, `buffs`, `sourceInstance`), paginate via `nextPageTimestamp`, filter client-side by `targetID`.
- Add target-filtered `Healing` (`includeResources: true`) and source-filtered player `Casts`.

**Measured live costs:** ~1 pt per table subquery, ~0.25 pt per plain events subquery, ~20–30 pts for 6 pulls of `Deaths` events + `includeResources` narrow windows; a full 36-pull audit + 6 event timelines = ~98 pts of 3,600/hr.

**WCL v2 filter gotcha:** `targetID` filters on `DamageTaken` / `Debuffs` / `Buffs` return self-only or empty results; `sourceID` filters on NPC actor IDs return 0. Target-filtered `Healing` and source-filtered player `Casts` work. Workaround: unfiltered `<=30s` window + `nextPageTimestamp` pagination + client-side filtering.

## Proven vs. Unprovable from WCL Logs

**Proven from WCL logs:**
- Exact killer, killing ability, and millisecond timestamp (`Deaths` events: `killerID`, `killingAbilityGameID`, `timestamp`)
- Lethal hit / absorb / overkill sequence (`DamageTaken` events)
- HP-after-heal trajectory (`0` external healing vs topped off, via `includeResources: true` + `Healing` events)
- Active defensive buffs at the moment of the hit (`buffs` field on `includeResources: true` events)
- `x`/`y` movement vs frozen coordinates across sampled events
- Specific add instance (`sourceInstance` + `masterData.actors(type: "NPC")`)

**Inferred / unprovable from logs alone (label clearly as hypotheses, never as fact):**
- Positioning *intent* (why coordinates were frozen: raid assignment, channel/cast lock, root/CC, or mistake)
- Exact mechanic touch millisecond between sampled event timestamps
- Cooldown availability outside sampled cast windows

## Role-Specific Patterns

### Tank Failures (detected indirectly)
- Death with high stacks of a debuff → missed tank swap
- Death from a frontal/cleave ability → bad positioning
- Multiple deaths in quick succession after tank death → raid lost aggro control

### Healer Failures (detected indirectly)
- Multiple players dying to non-lethal mechanics (took damage but should have been healed) → healing throughput or cooldown timing issue
- This is usually a raid-wide observation, not individual blame — note it as "healing pressure was high during [phase/mechanic]"

### DPS Failures (detected indirectly)
- Dying to easily avoidable mechanics → tunnel visioning the boss, not watching for mechanics
- Deaths during movement-heavy phases → not adapting rotation to mechanics

## Tone Rules

- **Constructive:** "died to X 4 times — here's a clip showing safe positions" not "keeps failing X"
- **Action-oriented:** Focus on what to do differently, not what went wrong
- **Brief:** 2-3 action items per player maximum
- **Encouraging:** Resources are help, not homework
- **Honest:** If the raid's biggest issue is a mechanic that most people are failing, say so clearly — it's a group problem, not individual blame

## What NOT to Report

- Parse differences that don't matter (45th vs 55th percentile)
- One-off deaths that didn't contribute to a wipe
- Talent or gear optimization (out of scope)
- Healer cooldown assignment (that's officer strategy)
- Unverified speculation presented as fact — positioning intent, or cooldown availability outside sampled cast windows (see "Proven vs. Unprovable from WCL Logs")
- Exhaustive full-fight unfiltered event dumps when a targeted `<=30s` window (template #17) answers the question
