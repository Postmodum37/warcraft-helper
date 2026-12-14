const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const wcl = require('../tailor/wcl.js');

const CACHE_DIR = path.join(__dirname, '../tailor/.cache');
const cacheSnapshot = () =>
  fs.existsSync(CACHE_DIR) ? fs.readdirSync(CACHE_DIR).sort() : null;

const ok = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

// Injected-fetch harness: counts token/api calls, records requests, fake clock.
function harness(apiFn, { expiresIn = 3600 } = {}) {
  const state = {
    tokenCalls: 0,
    apiCalls: [],
    sleeps: [],
    now: 1_000_000_000,
    lastBasic: null,
  };
  const fetchFn = async (url, opts = {}) => {
    if (String(url).includes('oauth/token')) {
      state.tokenCalls++;
      state.lastBasic = opts.headers?.Authorization ?? null;
      return ok({ access_token: `tok-${state.tokenCalls}`, expires_in: expiresIn });
    }
    state.apiCalls.push({ url: String(url), headers: opts.headers ?? {}, body: JSON.parse(opts.body ?? '{}') });
    return apiFn(state.apiCalls[state.apiCalls.length - 1], state.apiCalls.length, state);
  };
  wcl._resetToken();
  wcl._configure({
    fetch: fetchFn,
    sleep: async (ms) => { state.sleeps.push(ms); },
    now: () => state.now,
    tokenUrl: undefined,
    apiUrl: undefined,
  });
  return state;
}

test.beforeEach(() => {
  process.env.WCL_CLIENT_ID = 'test-id';
  process.env.WCL_CLIENT_SECRET = 'test-secret';
  delete process.env.WCL_ENV_FILE;
  delete process.env.WCL_TOKEN_URL;
  delete process.env.WCL_API_URL;
});

test.afterEach(() => {
  wcl._resetToken();
});

test('reuses a fresh token, refreshes inside the 5-minute margin, and single-flights concurrent fetches', async () => {
  const state = harness(() => ok({ data: { v: 1 } }));
  const start = state.now;

  assert.deepEqual(await wcl.query('q', {}), { v: 1 });
  assert.deepEqual(await wcl.query('q', {}), { v: 1 });
  assert.equal(state.tokenCalls, 1);
  assert.equal(state.apiCalls[0].headers.Authorization, 'Bearer tok-1');

  // 1ms before the margin boundary (start + 3600s - 300s): still fresh.
  state.now = start + (3600 - 300) * 1000 - 1;
  await wcl.query('q', {});
  assert.equal(state.tokenCalls, 1);

  // At the boundary the token is stale; three parallel queries share one mint.
  state.now = start + (3600 - 300) * 1000;
  const results = await Promise.all([wcl.query('q', {}), wcl.query('q', {}), wcl.query('q', {})]);
  assert.deepEqual(results, [{ v: 1 }, { v: 1 }, { v: 1 }]);
  assert.equal(state.tokenCalls, 2);
  assert.equal(state.apiCalls.at(-1).headers.Authorization, 'Bearer tok-2');
});

test('retries once on HTTP 401 with a fresh token and fails cleanly if 401 persists', async () => {
  const state = harness((req, n) =>
    n === 1 ? ok({ errors: [{ message: 'unauthorized' }] }, 401) : ok({ data: { v: 2 } }));
  assert.deepEqual(await wcl.query('q', {}), { v: 2 });
  assert.equal(state.tokenCalls, 2); // stale mint + one re-mint
  assert.equal(state.apiCalls.length, 2);
  assert.equal(state.apiCalls[1].headers.Authorization, 'Bearer tok-2');

  const state2 = harness(() => ok({ errors: [{ message: 'unauthorized' }] }, 401));
  await assert.rejects(wcl.query('q', {}), (err) => {
    assert.match(err.message, /HTTP 401/);
    assert.ok(!err.message.includes('tok-'));
    assert.ok(!err.message.includes('test-secret'));
    return true;
  });
  assert.equal(state2.tokenCalls, 2); // initial mint + exactly one retry, no loop
  assert.equal(state2.apiCalls.length, 2);

  // Concurrent 401s on the same stale token only refresh once.
  const state3 = harness((req) =>
    req.headers.Authorization === 'Bearer tok-1'
      ? ok({ errors: [{ message: 'unauthorized' }] }, 401)
      : ok({ data: { v: 22 } }));
  const res3 = await Promise.all([wcl.query('q', { a: 1 }), wcl.query('q', { a: 2 })]);
  assert.deepEqual(res3, [{ v: 22 }, { v: 22 }]);
  assert.equal(state3.tokenCalls, 2);
});

test('retries transient fetch rejections with backoff, then rethrows after exhausting attempts', async () => {
  let attempts = 0;
  const state = harness(() => {
    attempts++;
    if (attempts < 3) throw new TypeError('fetch failed');
    return ok({ data: { v: 3 } });
  });
  assert.deepEqual(await wcl.query('q', {}), { v: 3 });
  assert.equal(attempts, 3);
  assert.deepEqual(state.sleeps, [3000, 6000]);

  let attempts2 = 0;
  harness(() => {
    attempts2++;
    throw new TypeError('fetch failed');
  });
  await assert.rejects(wcl.query('q', {}), /fetch failed/);
  assert.equal(attempts2, 4);
});

test('events() with cache:false writes nothing to .cache, passes limit through, and paginates', async () => {
  const before = cacheSnapshot();
  const pages = {
    1000: { data: [{ timestamp: 1 }], nextPageTimestamp: 2000 },
    2000: { data: [{ timestamp: 2 }], nextPageTimestamp: null },
  };
  const state = harness((req) =>
    ok({ data: { reportData: { report: { events: pages[req.body.variables.start] } } } }));

  const fight = { id: 7, startTime: 1000, endTime: 5000 };
  const events = await wcl.events({ code: 'CODE', fight, filter: 'type = "cast"', cache: false, limit: 123 });
  assert.deepEqual(events, [{ timestamp: 1 }, { timestamp: 2 }]);
  assert.equal(state.apiCalls.length, 2);
  for (const call of state.apiCalls) {
    assert.equal(call.body.variables.limit, 123);
    assert.equal(call.body.variables.fight, 7);
    assert.match(call.body.query, /\$limit: Int!/);
  }
  assert.deepEqual(cacheSnapshot(), before);
});

test('events() returns [] cleanly on null report/events/data instead of throwing', async () => {
  const fight = { id: 7, startTime: 1000, endTime: 5000 };
  harness(() => ok({ data: { reportData: { report: null } } }));
  assert.deepEqual(await wcl.events({ code: 'C', fight, filter: 'f', cache: false }), []);

  harness(() => ok({ data: { reportData: { report: { events: null } } } }));
  assert.deepEqual(await wcl.events({ code: 'C', fight, filter: 'f', cache: false }), []);

  harness(() => ok({ data: null }));
  assert.deepEqual(await wcl.events({ code: 'C', fight, filter: 'f', cache: false }), []);
});

test('parses .env robustly (export, quotes, inline comments, CRLF, no trailing newline) without leaking secrets', async () => {
  const parsed = wcl._parseEnv(
    '  export WCL_CLIENT_ID = "id#with-hash" # trailing\r\n' +
    "WCL_CLIENT_SECRET='sec#ret' # comment\r\n" +
    '# comment line\r\n' +
    '\r\n' +
    'WCL_CLIENT_ID=unquoted # inline comment'); // last line, no trailing newline
  assert.equal(parsed.WCL_CLIENT_ID, 'unquoted');
  assert.equal(parsed.WCL_CLIENT_SECRET, 'sec#ret');

  // End to end through credentials(): env file supplies both keys.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wcl-js-test-'));
  try {
    const envPath = path.join(dir, '.env');
    fs.writeFileSync(envPath,
      'export WCL_CLIENT_ID = "id#1"\r\nWCL_CLIENT_SECRET=filesecret # comment');
    process.env.WCL_ENV_FILE = envPath;
    delete process.env.WCL_CLIENT_ID;
    delete process.env.WCL_CLIENT_SECRET;
    const state = harness(() => ok({ data: { v: 9 } }));
    assert.deepEqual(await wcl.query('q', {}), { v: 9 });
    const decoded = Buffer.from(state.lastBasic.replace('Basic ', ''), 'base64').toString('utf8');
    assert.equal(decoded, 'id#1:filesecret');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
