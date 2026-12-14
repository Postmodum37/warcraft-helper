// Offline regression tests for the warcraftlogs skill docs.
// Locks in the dogfood findings from the 36-pull Mythic Ula'tek review
// (report Q9NDFcVr7kJy3axm): every ```graphql block must stay structurally
// valid, and the documented caveats/recipes must remain where consumers
// (SKILL.md, raid-review) expect them. Zero network: repo files + python3.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readDoc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const QUERIES = readDoc('.claude/skills/warcraftlogs/references/queries.md');
const SCHEMA = readDoc('.claude/skills/warcraftlogs/references/schema.md');
const SKILL = readDoc('.claude/skills/warcraftlogs/SKILL.md');
const RR_SKILL = readDoc('.claude/skills/raid-review/SKILL.md');
const RR_GUIDE = readDoc('.claude/skills/raid-review/references/analysis-guide.md');
const RR_CLAUDE = readDoc('.claude/skills/raid-review/CLAUDE.md');

function graphqlBlocks(md) {
  return [...md.matchAll(/```graphql\r?\n([\s\S]*?)```/g)].map((m) => m[1]);
}

// One numbered template section of queries.md: from its `## N. ` heading to
// the next `## ` heading (or EOF).
function template(md, n) {
  const start = md.search(new RegExp(`^## ${n}\\. `, 'm'));
  assert.notEqual(start, -1, `queries.md template #${n} heading exists`);
  const next = md.indexOf('\n## ', start + 1);
  return md.slice(start, next === -1 ? undefined : next);
}

// Strip string literals and # comments so bracket balancing only sees structure.
function stripLiteralsAndComments(src) {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '"') {
      i++;
      while (i < src.length && src[i] !== '"') {
        if (src[i] === '\\') i++;
        i++;
      }
      i++; // closing quote
      continue;
    }
    if (c === '#') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

function assertBalanced(src, label) {
  const s = stripLiteralsAndComments(src);
  const stack = [];
  const pairs = { '}': '{', ')': '(', ']': '[' };
  for (const c of s) {
    if (c === '{' || c === '(' || c === '[') stack.push(c);
    else if (c === '}' || c === ')' || c === ']') {
      assert.equal(stack.pop(), pairs[c], `${label}: unbalanced '${c}'`);
    }
  }
  assert.equal(stack.length, 0, `${label}: ${stack.length} unclosed bracket(s)`);
}

for (const [name, md] of [['queries.md', QUERIES], ['schema.md', SCHEMA], ['raid-review/SKILL.md', RR_SKILL]]) {
  test(`${name}: every graphql block is non-empty, balanced, and has no quoted metric`, () => {
    const blocks = graphqlBlocks(md);
    assert.ok(blocks.length >= 1, `expected at least one graphql block in ${name}, got ${blocks.length}`);
    blocks.forEach((block, i) => {
      assert.ok(block.trim().length > 0, `${name} graphql block #${i} is empty`);
      assertBalanced(block, `${name} graphql block #${i}`);
      assert.doesNotMatch(
        block,
        /metric:\s*"(?:dps|hps|playerscore)"/,
        `${name} graphql block #${i} quotes a metric value (must be an unquoted enum)`,
      );
    });
  });
}

test('schema.md: ReportFight documents bossPercentage/fightPercentage as HP remaining at wipe', () => {
  const section = SCHEMA.slice(SCHEMA.indexOf('ReportFight:'), SCHEMA.indexOf('ReportFight:') + 800);
  assert.match(section, /`bossPercentage`, `fightPercentage`/);
  assert.match(section, /remaining/i);
  assert.match(section, /per-pull HP% progression/);
});

test('template #4: fights(killType: Encounters) exposes bossPercentage/fightPercentage', () => {
  const t4 = template(QUERIES, 4);
  assert.match(t4, /fights\(killType: Encounters\)/);
  assert.match(t4, /bossPercentage/);
  assert.match(t4, /fightPercentage/);
  assert.match(t4, /remaining/i);
  assert.match(t4, /cheapest way to chart per-pull/);
});

test('schema.md: events(...) documents includeResources and its added fields', () => {
  assert.match(SCHEMA, /killType, includeResources\)` → paginated events/);
  assert.match(SCHEMA, /`includeResources` \(`Boolean`\)/);
  for (const field of ['hitPoints', 'maxHitPoints', 'facing', 'absorb', 'classResources', 'resourceActor', 'sourceInstance']) {
    assert.ok(SCHEMA.includes(field), `schema.md documents ${field}`);
  }
});

test('template #17: lethal-sequence recipe (Deaths events, then narrow-window aliased events)', () => {
  const t17 = template(QUERIES, 17);
  assert.match(t17, /deaths: events\(dataType: Deaths, fightIDs: \[\$FIGHT_ID\], limit: 100\)/);
  assert.match(t17, /killingAbilityGameID/);
  assert.match(t17, /damageTaken: events\(dataType: DamageTaken, fightIDs: \[\$FIGHT_ID\], startTime/);
  assert.doesNotMatch(t17, /damageTaken: events\(dataType: DamageTaken, fightIDs: \[\$FIGHT_ID\], targetID/);
  assert.match(t17, /healing: events\(dataType: Healing, fightIDs: \[\$FIGHT_ID\], targetID: \$PLAYER_ID/);
  assert.match(t17, /casts: events\(dataType: Casts, fightIDs: \[\$FIGHT_ID\], sourceID: \$PLAYER_ID/);
  assert.match(t17, /includeResources: true/);
  assert.match(t17, /nextPageTimestamp/);
  assert.match(t17, /<=30s/);
});

test('template #16: masterData fetches both players and NPCs; schema.md mirrors the note', () => {
  const t16 = template(QUERIES, 16);
  assert.match(t16, /players: actors\(type: "Player"\)/);
  assert.match(t16, /npcs: actors\(type: "NPC"\)/);
  assert.match(t16, /gameID/);
  assert.match(t16, /bossPercentage/);
  assert.match(t16, /fightPercentage/);
  assert.match(t16, /killerID/);
  assert.match(SCHEMA, /npcs: actors\(type: "NPC"\)/);
});

test('filter gotcha: targetID on DamageTaken/Debuffs/Buffs and NPC sourceID, in schema.md + template #9', () => {
  const t9 = template(QUERIES, 9);
  for (const doc of [SCHEMA, t9]) {
    for (const dt of ['DamageTaken', 'Debuffs', 'Buffs']) {
      assert.ok(doc.includes(dt), `documents ${dt} in the targetID gotcha`);
    }
    assert.match(doc, /self-only or empty/);
    assert.match(doc, /NPC actor IDs/);
    assert.match(doc, /nextPageTimestamp/);
    assert.match(doc, /client-side/);
  }
  assert.match(t9, /includeResources: true/);
  // Target-filtered Healing and player source-filtered Casts are the working pair.
  assert.match(t9, /targetID: \$PLAYER_ID/);
  assert.match(t9, /sourceID: \$PLAYER_ID/);
});

test('aggregate Deaths tables cap ~200 entries; per-fight alias batching is the documented fix', () => {
  for (const [label, doc] of [['schema.md', SCHEMA], ['template #6', template(QUERIES, 6)], ['SKILL.md', SKILL]]) {
    assert.match(doc, /~200/, `${label} documents the ~200 cap`);
    assert.match(doc, /f1: table\(dataType: Deaths, fightIDs: \[1\]\)/, `${label} shows per-fight alias batching`);
  }
});

test('Deaths table abilities[0] is window damage, not the killing blow; confirm via Deaths events', () => {
  for (const [label, doc] of [['schema.md', SCHEMA], ['template #6', template(QUERIES, 6)], ['SKILL.md', SKILL]]) {
    assert.match(doc, /window/, `${label} says abilities[0] is window damage`);
    assert.ok(doc.includes('killingAbilityGameID'), `${label} points to killingAbilityGameID`);
  }
  assert.match(template(QUERIES, 17), /killingAbilityGameID/);
  // The stale deathEvents[] description must not come back.
  assert.doesNotMatch(SKILL, /deathEvents/);
});

test('Dispels: template #18 documents the nested shape; #5 and schema.md point at it', () => {
  const t18 = template(QUERIES, 18);
  assert.match(t18, /table\(dataType: Dispels, fightIDs: \[\$FIGHT_ID\]\)/);
  assert.match(t18, /data\.entries\[0\]\.entries\[\]/);
  assert.match(t18, /details\[\]/);
  assert.match(t18, /missedCasts\[\]/);
  assert.match(t18, /```python/);
  const t5 = template(QUERIES, 5);
  assert.match(t5, /Dispels/);
  assert.match(t5, /#18/);
  assert.match(SCHEMA, /Dispels table nested shape: `data\.entries\[0\]\.entries\[\]`/);
});

test('SKILL.md: measured query costs replace the events-are-expensive guidance', () => {
  assert.match(SKILL, /~1 point per `table\(\.\.\.\)` subquery/);
  assert.match(SKILL, /~0\.25 point per plain `events\(\.\.\.\)` subquery/);
  assert.match(SKILL, /~20–30 points/);
  assert.match(SKILL, /3,600\/hr/);
  assert.doesNotMatch(SKILL, /Only fetch events if you need detailed timeline data \(most expensive\)/);
});

// --- Dispels nested-shape parsing: run the snippet documented in template #18 ---

const dispelsFixture = {
  data: {
    entries: [
      {
        entries: [
          {
            name: 'Neurotoxin',
            guid: 405123,
            spellsBegun: 10,
            spellsInterrupted: 3,
            details: [
              { name: 'Healerone', id: 1, total: 2, actors: [], abilities: [] },
              { name: 'Healertwo', id: 2, total: 1, actors: [], abilities: [] },
            ],
            // no missedCasts on this debuff
          },
          {
            name: 'Poisonous Bite',
            guid: 1287036,
            spellsBegun: 4,
            spellsInterrupted: 2,
            details: [
              { name: 'Healerone', id: 1, total: 1, actors: [], abilities: [] },
            ],
            missedCasts: [
              {
                name: 'Blightscale Rawling 3',
                id: '83.3',
                guid: 261874,
                type: 'NPC',
                timestamp: 55466,
                target: { name: 'Ururur', id: 12, type: 'DemonHunter' },
              },
              {
                name: 'Blightscale Rawling 8',
                id: '83.8',
                guid: 261874,
                type: 'NPC',
                timestamp: 57944,
                target: { name: 'Ururur', id: 12, type: 'DemonHunter' },
              },
            ],
          },
        ],
      },
    ],
  },
};

function pythonSnippet() {
  const m = template(QUERIES, 18).match(/```python\r?\n([\s\S]*?)```/);
  assert.ok(m, 'template #18 contains a python parsing snippet');
  return m[1];
}

function runPython(code, stdin, args = []) {
  return new Promise((resolve) => {
    // -c (not `-`): a program read from stdin would leave nothing for json.load.
    const child = spawn('python3', ['-c', code, ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', () => resolve({ code: 1, stdout, stderr: `${stderr}python3 unavailable` }));
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
    child.stdin.on('error', () => {}); // EPIPE if python exits before stdin drains
    child.stdin.end(stdin ?? '');
  });
}

test('documented Dispels parser: aggregates details[] and missedCasts[], tolerates a debuff without missedCasts', async () => {
  const result = await runPython(pythonSnippet(), JSON.stringify(dispelsFixture));
  assert.equal(result.code, 0, `python3 failed: ${result.stderr}`);
  assert.deepEqual(JSON.parse(result.stdout), {
    dispels: { Healerone: 3, Healertwo: 1 },
    missedByDebuff: { 'Poisonous Bite': 2 },
    missedTargets: { Ururur: 2 },
  });
});

test('documented Dispels parser: accepts full wcl.sh GraphQL response envelope', async () => {
  const fullResponse = { data: { reportData: { report: { table: dispelsFixture } } } };
  const result = await runPython(pythonSnippet(), JSON.stringify(fullResponse));
  assert.equal(result.code, 0, `python3 failed: ${result.stderr}`);
  assert.deepEqual(JSON.parse(result.stdout), {
    dispels: { Healerone: 3, Healertwo: 1 },
    missedByDebuff: { 'Poisonous Bite': 2 },
    missedTargets: { Ururur: 2 },
  });
});

test('documented Dispels parser: empty data.entries yields empty aggregates', async () => {
  const result = await runPython(pythonSnippet(), JSON.stringify({ data: { entries: [] } }));
  assert.equal(result.code, 0, `python3 failed: ${result.stderr}`);
  assert.deepEqual(JSON.parse(result.stdout), { dispels: {}, missedByDebuff: {}, missedTargets: {} });
});

test('documented Dispels parser: re-parses a string-encoded table scalar', async () => {
  const result = await runPython(pythonSnippet(), JSON.stringify(JSON.stringify(dispelsFixture)));
  assert.equal(result.code, 0, `python3 failed: ${result.stderr}`);
  assert.deepEqual(JSON.parse(result.stdout), {
    dispels: { Healerone: 3, Healertwo: 1 },
    missedByDebuff: { 'Poisonous Bite': 2 },
    missedTargets: { Ururur: 2 },
  });
});

// --- raid-review skill cross-skill invariants ---

test('raid-review docs: fold all dogfood fixes and drop outdated v1 event-cost ban', () => {
  assert.match(RR_SKILL, /bossPercentage/);
  assert.match(RR_SKILL, /fightPercentage/);
  assert.match(RR_SKILL, /npcs: actors\(type: "NPC"\)/);
  assert.match(RR_SKILL, /~200/);
  assert.match(RR_SKILL, /~98 pts/);
  assert.match(RR_SKILL, /includeResources: true/);
  assert.match(RR_SKILL, /killingAbilityGameID/);
  assert.match(RR_SKILL, /template #17/);
  assert.match(RR_SKILL, /template #18/);

  assert.match(RR_GUIDE, /damage\.abilities\[0\]/);
  assert.match(RR_GUIDE, /killingAbilityGameID/);
  assert.match(RR_GUIDE, /~200/);
  assert.match(RR_GUIDE, /data\.entries\[0\]\.entries\[\]/);
  assert.match(RR_GUIDE, /Proven vs\. Unprovable from WCL Logs/);
  assert.match(RR_GUIDE, /Positioning \*intent\*/);
  assert.doesNotMatch(RR_GUIDE, /too API-expensive for v1/);
  assert.doesNotMatch(RR_GUIDE, /deathEvents/);

  assert.match(RR_CLAUDE, /#17/);
  assert.match(RR_CLAUDE, /#18/);
});
