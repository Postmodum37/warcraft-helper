// Offline unit tests for rio.sh / raidbots.sh / sim.sh.
// All HTTP goes to local mock servers on 127.0.0.1:0 — zero live network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RIO = path.join(ROOT, '.claude/skills/raiderio/scripts/rio.sh');
const RAIDBOTS = path.join(ROOT, '.claude/skills/sim/scripts/raidbots.sh');
const SIM = path.join(ROOT, '.claude/skills/sim/scripts/sim.sh');

function run(script, args, env = {}) {
  return new Promise((resolve) => {
    execFile(script, args, {
      env: { ...process.env, ...env },
      timeout: 30000,
    }, (error, stdout, stderr) => {
      resolve({
        code: error ? (error.code ?? 1) : 0,
        stdout: stdout ?? '',
        stderr: stderr ?? '',
      });
    });
  });
}

async function startServer(handler) {
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      let body = null;
      try { body = raw ? JSON.parse(raw) : null; } catch { body = raw; }
      requests.push({ method: req.method, url: req.url, body, raw });
      handler(req, res, requests[requests.length - 1]);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    server,
    requests,
    base: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => {
      server.closeAllConnections?.();
      server.close(() => resolve());
    }),
  };
}

function json(res, code, obj) {
  const body = typeof obj === 'string' ? obj : JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(body);
}

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scripts-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeProfile(dir) {
  const p = path.join(dir, 'profile.simc');
  fs.writeFileSync(p, 'warrior="Test"\nlevel=80\nhead=,id=1\n');
  return p;
}

// SimHammer mock: healthy, accepts POSTs, poll instantly done.
function simHandler(req, res) {
  if (req.method === 'GET' && req.url === '/health') return json(res, 200, { status: 'ok' });
  if (req.method === 'POST') return json(res, 200, { id: 'job-1', status: 'pending' });
  if (req.method === 'GET' && req.url === '/api/sim/job-1') {
    return json(res, 200, { id: 'job-1', status: 'done', progress: 100, result: { dps: 123456 } });
  }
  if (req.method === 'GET' && req.url === '/api/sim/job-1/raw') {
    return json(res, 200, { dps: 123456 });
  }
  return json(res, 404, { error: 'not found' });
}

async function simEnv(t, handler = simHandler) {
  const mock = await startServer(handler);
  t.after(() => mock.close());
  const dir = tmpDir(t);
  const envFile = path.join(dir, 'empty.env');
  fs.writeFileSync(envFile, '');
  return {
    mock,
    dir,
    env: {
      SIMHAMMER_URL: mock.base,
      SIM_ENV_FILE: envFile,
      SIM_POLL_INTERVAL: '0.01',
      SIM_MAX_TIMEOUT: '5',
    },
  };
}

function errorLineCount(stderr) {
  return stderr.split('\n').filter((l) => l.includes('Error:')).length;
}

// ---------------- rio.sh ----------------

test('rio: accented character name is percent-encoded', async (t) => {
  const mock = await startServer((req, res) => json(res, 200, { name: 'Yézo' }));
  t.after(() => mock.close());
  const r = await run(RIO, ['characters/profile', 'region=us', 'realm=illidan', 'name=Yézo'], { RIO_BASE_URL: mock.base });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(mock.requests.length, 1);
  assert.ok(mock.requests[0].url.startsWith('/characters/profile?'), mock.requests[0].url);
  assert.ok(mock.requests[0].url.includes('name=Y%C3%A9zo'), mock.requests[0].url);
  assert.deepEqual(JSON.parse(r.stdout), { name: 'Yézo' });
});

test('rio: spaces and special chars are percent-encoded, output pretty-printed', async (t) => {
  const mock = await startServer((req, res) => json(res, 200, { ok: true }));
  t.after(() => mock.close());
  const r = await run(RIO, [
    'characters/profile',
    'name=Blood Legion&Foo#1',
    'fields=mythic_plus_scores_by_season:current,gear',
  ], { RIO_BASE_URL: mock.base });
  assert.equal(r.code, 0, r.stderr);
  const url = mock.requests[0].url;
  assert.ok(url.includes('name=Blood%20Legion%26Foo%231'), url);
  assert.ok(url.includes('fields=mythic_plus_scores_by_season%3Acurrent%2Cgear'), url);
  // Pretty JSON: indented, multi-line.
  assert.ok(r.stdout.includes('\n    "ok": true'), r.stdout);
  assert.deepEqual(JSON.parse(r.stdout), { ok: true });
});

test('rio: malformed param without = fails before any HTTP call', async (t) => {
  const mock = await startServer((req, res) => json(res, 200, {}));
  t.after(() => mock.close());
  const r = await run(RIO, ['characters/profile', 'bogus'], { RIO_BASE_URL: mock.base });
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /Error:/);
  assert.equal(mock.requests.length, 0);
});

for (const code of [400, 500]) {
  test(`rio: HTTP ${code} exits non-zero with error on stderr`, async (t) => {
    const mock = await startServer((req, res) => json(res, code, { error: 'boom' }));
    t.after(() => mock.close());
    const r = await run(RIO, ['characters/profile', 'name=X'], { RIO_BASE_URL: mock.base });
    assert.notEqual(r.code, 0);
    assert.match(r.stderr, new RegExp(`HTTP ${code}`));
  });
}

test('rio: empty 200 body exits 0', async (t) => {
  const mock = await startServer((req, res) => { res.writeHead(200); res.end(); });
  t.after(() => mock.close());
  const r = await run(RIO, ['mythic-plus/affixes'], { RIO_BASE_URL: mock.base });
  assert.equal(r.code, 0, r.stderr);
});

// ---------------- raidbots.sh ----------------

test('raidbots: report arg is encoded as a single path segment', async (t) => {
  const mock = await startServer((req, res) => json(res, 200, { ok: 1 }));
  t.after(() => mock.close());
  const arg = 'Yézo #1/..';
  const r = await run(RAIDBOTS, ['report', arg], { RAIDBOTS_URL: mock.base });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(mock.requests[0].url, `/reports/${encodeURIComponent(arg)}/data.json`);
});

test('raidbots: static arg is encoded as a single path segment', async (t) => {
  const mock = await startServer((req, res) => json(res, 200, { ok: 1 }));
  t.after(() => mock.close());
  const arg = 'Yézo #1/..';
  const r = await run(RAIDBOTS, ['static', arg], {
    RAIDBOTS_URL: mock.base,
    RAIDBOTS_STATIC: `${mock.base}/static/data`,
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(mock.requests[0].url, `/static/data/live/${encodeURIComponent(arg)}.json`);
});

test('raidbots: HTTP 403 exits non-zero with error on stderr', async (t) => {
  const mock = await startServer((req, res) => json(res, 403, { error: 'AccessDenied' }));
  t.after(() => mock.close());
  const r = await run(RAIDBOTS, ['report', 'abc'], { RAIDBOTS_URL: mock.base });
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /HTTP 403/);
  assert.match(r.stderr, /AccessDenied/);
});

// ---------------- sim.sh: submission payloads ----------------

test('sim: quick-sim posts sim_type=quick to /api/sim and polls to done', async (t) => {
  const { mock, dir, env } = await simEnv(t);
  const profile = writeProfile(dir);
  const r = await run(SIM, ['quick-sim', profile], env);
  assert.equal(r.code, 0, r.stderr);
  const post = mock.requests.find((x) => x.method === 'POST');
  assert.equal(post.url, '/api/sim');
  assert.equal(post.body.sim_type, 'quick');
  assert.match(post.body.simc_input, /warrior="Test"/);
  assert.equal(JSON.parse(r.stdout).result.dps, 123456);
});

test('sim: stat-weights posts sim_type=stat_weights to /api/sim', async (t) => {
  const { mock, dir, env } = await simEnv(t);
  const r = await run(SIM, ['stat-weights', writeProfile(dir)], env);
  assert.equal(r.code, 0, r.stderr);
  const post = mock.requests.find((x) => x.method === 'POST');
  assert.equal(post.url, '/api/sim');
  assert.equal(post.body.sim_type, 'stat_weights');
  assert.equal(JSON.parse(r.stdout).result.dps, 123456);
});

test('sim: top-gear without items fails with usage and zero HTTP calls', async (t) => {
  const { mock, dir, env } = await simEnv(t);
  const r = await run(SIM, ['top-gear', writeProfile(dir)], env);
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /top-gear/);
  assert.match(r.stderr, /items/);
  assert.equal(mock.requests.length, 0);
});

test('sim: top-gear with empty selected_items fails before any HTTP call', async (t) => {
  const { mock, dir, env } = await simEnv(t);
  const r = await run(SIM, ['top-gear', writeProfile(dir), '{"selected_items":{}}'], env);
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /Error:/);
  assert.equal(mock.requests.length, 0);
});

test('sim: top-gear with invalid JSON fails before any HTTP call', async (t) => {
  const { mock, dir, env } = await simEnv(t);
  const r = await run(SIM, ['top-gear', writeProfile(dir), 'not-json{'], env);
  assert.notEqual(r.code, 0);
  assert.equal(mock.requests.length, 0);
});

test('sim: top-gear succeeds with a config JSON file (no sim_type)', async (t) => {
  const { mock, dir, env } = await simEnv(t);
  const itemsFile = path.join(dir, 'items.json');
  const config = {
    selected_items: { trinket1: [0, 1], finger1: [0] },
    items_by_slot: { trinket1: [{ item_id: 1 }, { item_id: 2 }], finger1: [{ item_id: 3 }] },
    iterations: 5000,
  };
  fs.writeFileSync(itemsFile, JSON.stringify(config));
  const r = await run(SIM, ['top-gear', writeProfile(dir), itemsFile], env);
  assert.equal(r.code, 0, r.stderr);
  const post = mock.requests.find((x) => x.method === 'POST');
  assert.equal(post.url, '/api/top-gear/sim');
  assert.deepEqual(post.body.selected_items, config.selected_items);
  assert.deepEqual(post.body.items_by_slot, config.items_by_slot);
  assert.equal(post.body.iterations, 5000);
  assert.ok(!('sim_type' in post.body), JSON.stringify(post.body));
  assert.match(post.body.simc_input, /Test/);
});

test('sim: top-gear succeeds with inline selected_items + items_by_slot arg', async (t) => {
  const { mock, dir, env } = await simEnv(t);
  const r = await run(SIM, [
    'top-gear', writeProfile(dir),
    '{"trinket1":[0,2]}',
    '{"trinket1":[{"item_id":9},{"item_id":10},{"item_id":11}]}',
  ], env);
  assert.equal(r.code, 0, r.stderr);
  const post = mock.requests.find((x) => x.method === 'POST');
  assert.equal(post.url, '/api/top-gear/sim');
  assert.deepEqual(post.body.selected_items, { trinket1: [0, 2] });
  assert.deepEqual(post.body.items_by_slot, { trinket1: [{ item_id: 9 }, { item_id: 10 }, { item_id: 11 }] });
  assert.ok(!('sim_type' in post.body));
});

test('sim: top-gear allows items_by_slot: null per SimHammer API', async (t) => {
  const { mock, dir, env } = await simEnv(t);
  const r = await run(SIM, [
    'top-gear', writeProfile(dir),
    '{"selected_items":{"trinket1":[0,1]},"items_by_slot":null}',
  ], env);
  assert.equal(r.code, 0, r.stderr);
  const post = mock.requests.find((x) => x.method === 'POST');
  assert.equal(post.url, '/api/top-gear/sim');
  assert.deepEqual(post.body.selected_items, { trinket1: [0, 1] });
  assert.equal(post.body.items_by_slot, null);
});

test('sim: droptimizer without drop items fails with usage and zero HTTP calls', async (t) => {
  const { mock, dir, env } = await simEnv(t);
  const r = await run(SIM, ['droptimizer', writeProfile(dir)], env);
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /droptimizer/);
  assert.equal(mock.requests.length, 0);
});

test('sim: droptimizer with empty array fails before any HTTP call', async (t) => {
  const { mock, dir, env } = await simEnv(t);
  const r = await run(SIM, ['droptimizer', writeProfile(dir), '[]'], env);
  assert.notEqual(r.code, 0);
  assert.equal(mock.requests.length, 0);
});

test('sim: droptimizer succeeds with a bare JSON array (no sim_type)', async (t) => {
  const { mock, dir, env } = await simEnv(t);
  const drops = [{ item_id: 12345, name: 'Trinket' }, { item_id: 999 }];
  const r = await run(SIM, ['droptimizer', writeProfile(dir), JSON.stringify(drops)], env);
  assert.equal(r.code, 0, r.stderr);
  const post = mock.requests.find((x) => x.method === 'POST');
  assert.equal(post.url, '/api/droptimizer/sim');
  assert.deepEqual(post.body.drop_items, drops);
  assert.ok(!('sim_type' in post.body));
});

test('sim: droptimizer succeeds with object containing drop_items from a file', async (t) => {
  const { mock, dir, env } = await simEnv(t);
  const dropsFile = path.join(dir, 'drops.json');
  const config = { drop_items: [{ item_id: 5 }], iterations: 2000 };
  fs.writeFileSync(dropsFile, JSON.stringify(config));
  const r = await run(SIM, ['droptimizer', writeProfile(dir), dropsFile], env);
  assert.equal(r.code, 0, r.stderr);
  const post = mock.requests.find((x) => x.method === 'POST');
  assert.equal(post.url, '/api/droptimizer/sim');
  assert.deepEqual(post.body.drop_items, config.drop_items);
  assert.equal(post.body.iterations, 2000);
  assert.ok(!('sim_type' in post.body));
});

// ---------------- sim.sh: health (H3 double-error regression) ----------------

test('sim: health healthy server exits 0 with pretty JSON', async (t) => {
  const { env } = await simEnv(t);
  const r = await run(SIM, ['health'], env);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { status: 'ok' });
  assert.ok(r.stdout.includes('\n    "status": "ok"'), r.stdout);
});

test('sim: health unreachable prints exactly ONE Error line and exits 1', async (t) => {
  const dir = tmpDir(t);
  const envFile = path.join(dir, 'empty.env');
  fs.writeFileSync(envFile, '');
  // Grab a free port, then close it so connections are refused.
  const probe = await startServer((req, res) => json(res, 200, {}));
  const deadBase = probe.base;
  await probe.close();
  const r = await run(SIM, ['health'], {
    SIMHAMMER_URL: deadBase,
    SIM_ENV_FILE: envFile,
    SIM_POLL_INTERVAL: '0.01',
    SIM_MAX_TIMEOUT: '5',
  });
  assert.notEqual(r.code, 0);
  assert.equal(errorLineCount(r.stderr), 1, r.stderr);
});

test('sim: health HTTP 500 prints exactly ONE Error line and exits 1', async (t) => {
  const mock = await startServer((req, res) => json(res, 500, { error: 'boom' }));
  t.after(() => mock.close());
  const dir = tmpDir(t);
  const envFile = path.join(dir, 'empty.env');
  fs.writeFileSync(envFile, '');
  const r = await run(SIM, ['health'], {
    SIMHAMMER_URL: mock.base,
    SIM_ENV_FILE: envFile,
    SIM_POLL_INTERVAL: '0.01',
    SIM_MAX_TIMEOUT: '5',
  });
  assert.notEqual(r.code, 0);
  assert.equal(errorLineCount(r.stderr), 1, r.stderr);
  assert.match(r.stderr, /HTTP 500/);
});

// ---------------- sim.sh: .env loader ----------------

test('sim: .env loader handles export/quotes/spaces/comment/CRLF via SIM_ENV_FILE', async (t) => {
  const mock = await startServer((req, res) => json(res, 200, { status: 'ok' }));
  t.after(() => mock.close());
  const dir = tmpDir(t);
  const envFile = path.join(dir, 'sim.env');
  fs.writeFileSync(envFile,
    '# comment\r\n' +
    `export SIMHAMMER_URL = "${mock.base}" # trailing comment\r\n`);
  const env = { ...process.env, SIM_ENV_FILE: envFile };
  delete env.SIMHAMMER_URL;
  const r = await new Promise((resolve) => {
    execFile(SIM, ['health'], { env, timeout: 30000 }, (error, stdout, stderr) => {
      resolve({ code: error ? (error.code ?? 1) : 0, stdout: stdout ?? '', stderr: stderr ?? '' });
    });
  });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { status: 'ok' });
});

test('sim: .env loader does not clobber an already-set SIMHAMMER_URL', async (t) => {
  const mock = await startServer(simHandler);
  t.after(() => mock.close());
  const dir = tmpDir(t);
  const envFile = path.join(dir, 'sim.env');
  // Points at a dead port; must be ignored because env already sets the URL.
  fs.writeFileSync(envFile, 'SIMHAMMER_URL=http://127.0.0.1:1\n');
  const r = await run(SIM, ['health'], { SIMHAMMER_URL: mock.base, SIM_ENV_FILE: envFile });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { status: 'ok' });
});
