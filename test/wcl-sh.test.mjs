import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.claude/skills/warcraftlogs/scripts/wcl.sh');
const LEGACY_CACHE = '/tmp/wcl_token_cache';

// Mutable mock-server state, reset per test.
let state;
function resetState() {
  state = {
    tokenCalls: 0,
    apiCalls: [],
    lastBasic: null, // {id, secret}
    tokenStatus: 200,
    tokenBody: null, // null -> mint tok-<n>
    apiHandler: null, // (req, res, call) => void; null -> 200 {data:{hello:'world'}}
  };
}
resetState();

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const raw = Buffer.concat(chunks).toString('utf8');
    if (req.url === '/oauth/token') {
      state.tokenCalls++;
      const auth = req.headers.authorization ?? '';
      if (auth.startsWith('Basic ')) {
        const decoded = Buffer.from(auth.slice(6), 'base64').toString('utf8');
        const i = decoded.indexOf(':');
        state.lastBasic = { id: decoded.slice(0, i), secret: decoded.slice(i + 1) };
      } else {
        state.lastBasic = null;
      }
      if (state.tokenStatus === 200 && state.tokenBody === null) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ access_token: `tok-${state.tokenCalls}`, token_type: 'Bearer', expires_in: 3600 }));
      } else {
        res.writeHead(state.tokenStatus, { 'Content-Type': 'application/json' });
        res.end(typeof state.tokenBody === 'string' ? state.tokenBody : JSON.stringify(state.tokenBody ?? {}));
      }
      return;
    }
    if (req.url === '/api/v2/client') {
      let body = null;
      try { body = JSON.parse(raw); } catch { /* recorded raw */ }
      const call = { auth: req.headers.authorization ?? '', body, raw };
      state.apiCalls.push(call);
      if (state.apiHandler) {
        state.apiHandler(call, res, state.apiCalls.length);
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: { hello: 'world' } }));
      }
      return;
    }
    res.writeHead(404);
    res.end();
  });
});

let port;
before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = server.address().port;
});
after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

function makeTemp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wcl-sh-test-'));
  const xdg = path.join(dir, 'state');
  const envFile = path.join(dir, '.env');
  return { dir, xdg, envFile, stateDir: path.join(xdg, 'warcraft-helper') };
}

// Async spawn (not spawnSync): the mock server lives in this process, so the
// event loop must stay free to answer while wcl.sh runs.
function runWcl({ xdg, envFile, env = {}, query = '{ hello }' } = {}) {
  const fullEnv = {
    PATH: process.env.PATH,
    HOME: path.join(xdg, '..', 'home'),
    XDG_STATE_HOME: xdg,
    WCL_ENV_FILE: envFile,
    WCL_TOKEN_URL: `http://127.0.0.1:${port}/oauth/token`,
    WCL_API_URL: `http://127.0.0.1:${port}/api/v2/client`,
    ...env,
  };
  // Drop credential keys unless the test set them explicitly.
  for (const k of ['WCL_CLIENT_ID', 'WCL_CLIENT_SECRET']) {
    if (!(k in env)) delete fullEnv[k];
  }
  return new Promise((resolve) => {
    const child = spawn('bash', [SCRIPT, query], { env: fullEnv });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 20000);
    child.on('error', (err) => { clearTimeout(timer); resolve({ status: null, stdout, stderr: stderr + String(err) }); });
    child.on('close', (status) => { clearTimeout(timer); resolve({ status, stdout, stderr }); });
  });
}

const creds = (id = 'env-id', secret = 'env-secret') => ({ WCL_CLIENT_ID: id, WCL_CLIENT_SECRET: secret });
const sha32 = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 32);
const modeOf = (p) => fs.statSync(p).mode & 0o777;

test('.env parsing: export prefix, spaces around =, single/double quotes with # inside', async () => {
  resetState();
  const t = makeTemp();
  try {
    fs.writeFileSync(t.envFile,
      '  export WCL_CLIENT_ID = "id#1"\n' +
      "export WCL_CLIENT_SECRET = 'sec#ret'\n");
    const r = await runWcl({ xdg: t.xdg, envFile: t.envFile });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(state.lastBasic, { id: 'id#1', secret: 'sec#ret' });
  } finally { fs.rmSync(t.dir, { recursive: true, force: true }); }
});

test('.env parsing: unquoted inline # comment, CRLF, comments/blank/malformed lines, no trailing newline', async () => {
  resetState();
  const t = makeTemp();
  try {
    fs.writeFileSync(t.envFile,
      '# a comment\r\n' +
      '\r\n' +
      'NOT A VALID LINE\r\n' +
      '=nokey\r\n' +
      'BAD-KEY=nope\r\n' +
      'OTHER_UNRELATED=ignored\r\n' +
      ' WCL_CLIENT_SECRET = unquoted-secret # trailing comment\r\n' +
      'WCL_CLIENT_ID=crlf-id # inline comment'); // no trailing newline
    const r = await runWcl({ xdg: t.xdg, envFile: t.envFile });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(state.lastBasic, { id: 'crlf-id', secret: 'unquoted-secret' });
  } finally { fs.rmSync(t.dir, { recursive: true, force: true }); }
});

test('.env precedence: env vars win per key, missing key filled from .env', async () => {
  resetState();
  const t = makeTemp();
  try {
    fs.writeFileSync(t.envFile, 'WCL_CLIENT_ID=file-id\nWCL_CLIENT_SECRET=file-secret\n');
    // Only ID in env: secret comes from the file, ID is not overwritten.
    let r = await runWcl({ xdg: t.xdg, envFile: t.envFile, env: { WCL_CLIENT_ID: 'env-id' } });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(state.lastBasic, { id: 'env-id', secret: 'file-secret' });

    // Both in env: file ignored entirely (fresh state so a token is minted).
    resetState();
    const t2 = makeTemp();
    try {
      fs.writeFileSync(t2.envFile, 'WCL_CLIENT_ID=file-id\nWCL_CLIENT_SECRET=file-secret\n');
      r = await runWcl({ xdg: t2.xdg, envFile: t2.envFile, env: creds('env-id', 'env-secret') });
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(state.lastBasic, { id: 'env-id', secret: 'env-secret' });
    } finally { fs.rmSync(t2.dir, { recursive: true, force: true }); }
  } finally { fs.rmSync(t.dir, { recursive: true, force: true }); }
});

test('HTTP 200 GraphQL errors array fails loudly on stderr; valid 200 prints pretty JSON to stdout', async () => {
  resetState();
  const t = makeTemp();
  try {
    let r = await runWcl({ xdg: t.xdg, envFile: t.envFile, env: creds() });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /"hello": "world"/);

    resetState();
    const t2 = makeTemp();
    try {
      state.apiHandler = (call, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ errors: [{ message: 'Cannot query field "nope"' }], data: null }));
      };
      r = await runWcl({ xdg: t2.xdg, envFile: t2.envFile, env: creds() });
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /Cannot query field/);
      assert.ok(!r.stdout.includes('Cannot query field'));
    } finally { fs.rmSync(t2.dir, { recursive: true, force: true }); }
  } finally { fs.rmSync(t.dir, { recursive: true, force: true }); }
});

test('token cache: 0700 state dir, 0600 keyed file, key differs per client ID, reused, corrupt is a miss, /tmp untouched', async () => {
  resetState();
  const t = makeTemp();
  const legacyBefore = fs.existsSync(LEGACY_CACHE) ? fs.statSync(LEGACY_CACHE).mtimeMs : null;
  try {
    let r = await runWcl({ xdg: t.xdg, envFile: t.envFile, env: creds('id-one', 'secret-one') });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(modeOf(t.stateDir), 0o700);

    const fileOne = path.join(t.stateDir, `wcl-token-${sha32('id-one')}.cache`);
    assert.ok(fs.existsSync(fileOne), 'cache file for id-one exists');
    assert.equal(modeOf(fileOne), 0o600);
    assert.equal(state.tokenCalls, 1);

    // Reused on the second call: no new mint.
    r = await runWcl({ xdg: t.xdg, envFile: t.envFile, env: creds('id-one', 'secret-one') });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(state.tokenCalls, 1);
    assert.equal(state.apiCalls.at(-1).auth, 'Bearer tok-1');

    // A different client ID gets a different cache file (and its own mint).
    r = await runWcl({ xdg: t.xdg, envFile: t.envFile, env: creds('id-two', 'secret-two') });
    assert.equal(r.status, 0, r.stderr);
    const fileTwo = path.join(t.stateDir, `wcl-token-${sha32('id-two')}.cache`);
    assert.ok(fs.existsSync(fileTwo), 'cache file for id-two exists');
    assert.notEqual(fileOne, fileTwo);
    assert.equal(state.tokenCalls, 2);

    // Corrupt cache file is treated as a miss, then repaired.
    fs.writeFileSync(fileOne, 'garbage-not-a-timestamp\n');
    fs.chmodSync(fileOne, 0o600);
    r = await runWcl({ xdg: t.xdg, envFile: t.envFile, env: creds('id-one', 'secret-one') });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(state.tokenCalls, 3);

    // The legacy shared /tmp cache was never touched.
    const legacyAfter = fs.existsSync(LEGACY_CACHE) ? fs.statSync(LEGACY_CACHE).mtimeMs : null;
    assert.equal(legacyAfter, legacyBefore);
  } finally { fs.rmSync(t.dir, { recursive: true, force: true }); }
});

test('HTTP 401 invalidates the cache and retries exactly once; persistent 401 fails without looping', async () => {
  resetState();
  const t = makeTemp();
  try {
    // Populate the cache (tok-1).
    let r = await runWcl({ xdg: t.xdg, envFile: t.envFile, env: creds() });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(state.tokenCalls, 1);

    // Next call: cached token rejected with 401 (empty body, no trailing
    // newline), fresh token succeeds.
    state.apiHandler = (call, res) => {
      if (call.auth === 'Bearer tok-1') { res.writeHead(401); res.end(); }
      else { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: { ok: true } })); }
    };
    const apiBefore = state.apiCalls.length;
    r = await runWcl({ xdg: t.xdg, envFile: t.envFile, env: creds() });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(state.apiCalls.length - apiBefore, 2);
    assert.equal(state.tokenCalls, 2);
    assert.equal(state.apiCalls.at(-1).auth, 'Bearer tok-2');

    // Persistent 401: one retry with a fresh token, then fail.
    resetState();
    const t2 = makeTemp();
    try {
      state.apiHandler = (call, res) => { res.writeHead(401); res.end(); };
      r = await runWcl({ xdg: t2.xdg, envFile: t2.envFile, env: creds() });
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /HTTP 401/);
      assert.equal(state.tokenCalls, 2);
      assert.equal(state.apiCalls.length, 2);
    } finally { fs.rmSync(t2.dir, { recursive: true, force: true }); }
  } finally { fs.rmSync(t.dir, { recursive: true, force: true }); }
});

test('HTTP 404 with a cached token invalidates and retries once; with a fresh token it does not retry', async () => {
  resetState();
  const t = makeTemp();
  try {
    let r = await runWcl({ xdg: t.xdg, envFile: t.envFile, env: creds() });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(state.tokenCalls, 1);

    // Cached tok-1 -> 404; fresh tok-2 -> ok.
    state.apiHandler = (call, res) => {
      if (call.auth === 'Bearer tok-1') { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ errors: [{ message: 'not found' }] })); }
      else { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: { ok: true } })); }
    };
    const apiBefore = state.apiCalls.length;
    r = await runWcl({ xdg: t.xdg, envFile: t.envFile, env: creds() });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(state.apiCalls.length - apiBefore, 2);
    assert.equal(state.tokenCalls, 2);

    // Fresh token (empty cache) -> 404: no retry, fail at once.
    resetState();
    const t2 = makeTemp();
    try {
      state.apiHandler = (call, res) => { res.writeHead(404); res.end(); };
      r = await runWcl({ xdg: t2.xdg, envFile: t2.envFile, env: creds() });
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /HTTP 404/);
      assert.equal(state.tokenCalls, 1);
      assert.equal(state.apiCalls.length, 1);
    } finally { fs.rmSync(t2.dir, { recursive: true, force: true }); }
  } finally { fs.rmSync(t.dir, { recursive: true, force: true }); }
});

test('OAuth failure reports only status + error code, never the response body, token, or secret', async () => {
  resetState();
  const t = makeTemp();
  try {
    state.tokenStatus = 401;
    state.tokenBody = {
      error: 'invalid_client',
      error_description: 'bad credentials SUPERSECRETVALUE should-not-leak',
      access_token: 'should-not-leak-token',
    };
    const r = await runWcl({ xdg: t.xdg, envFile: t.envFile, env: creds('some-id', 'SUPERSECRETVALUE') });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /HTTP 401/);
    assert.match(r.stderr, /invalid_client/);
    assert.ok(!r.stderr.includes('SUPERSECRETVALUE'), 'secret not in stderr');
    assert.ok(!r.stderr.includes('should-not-leak'), 'token endpoint body not in stderr');
    assert.ok(!r.stdout.includes('SUPERSECRETVALUE'));
    assert.equal(state.apiCalls.length, 0);
  } finally { fs.rmSync(t.dir, { recursive: true, force: true }); }
});
