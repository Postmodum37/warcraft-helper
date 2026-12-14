// WarcraftLogs v2 client for Node. Credentials come from the environment or the
// warcraftlogs skill's .env; fight-scoped answers are cached on disk, since a
// finished fight never changes and reruns then cost no API points.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DEFAULT_ENV_FILE = path.join(__dirname, '../../.claude/skills/warcraftlogs/.env');
const CACHE_DIR = path.join(__dirname, '.cache');
const DEFAULT_TOKEN_URL = 'https://www.warcraftlogs.com/oauth/token';
const DEFAULT_API_URL = 'https://www.warcraftlogs.com/api/v2/client';
const MARGIN_MS = 300_000;
const DEFAULT_TTL_MS = 3_600_000;

// Test hooks, replaced via _configure(). Production defaults are the globals.
let fetchImpl = globalThis.fetch;
let sleepImpl = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let nowImpl = () => Date.now();
let tokenUrlOverride;
let apiUrlOverride;

function tokenUrl() {
  return tokenUrlOverride || process.env.WCL_TOKEN_URL || DEFAULT_TOKEN_URL;
}

function apiUrl() {
  return apiUrlOverride || process.env.WCL_API_URL || DEFAULT_API_URL;
}

function envFile() {
  return process.env.WCL_ENV_FILE || DEFAULT_ENV_FILE;
}

// Minimal dotenv parser: optional `export `, whitespace around `=`, single or
// double quotes (a `#` inside quotes is literal), inline `#` comments on
// unquoted values, CRLF endings, and a final line without a newline.
function parseEnv(text) {
  const env = {};
  for (const rawLine of String(text ?? '').split(/\r\n|\r|\n/)) {
    let line = rawLine.replace(/^\s+/, '');
    if (!line || line.startsWith('#')) continue;
    line = line.replace(/^export\s+/, '');
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let val = m[2];
    if (val.startsWith("'") || val.startsWith('"')) {
      const quote = val[0];
      let out = '';
      for (let i = 1; i < val.length; i++) {
        const ch = val[i];
        if (quote === '"' && ch === '\\' && i + 1 < val.length && (val[i + 1] === '"' || val[i + 1] === '\\')) {
          out += val[i + 1];
          i++;
          continue;
        }
        if (ch === quote) break;
        out += ch;
      }
      val = out;
    } else if (val.startsWith('#')) {
      val = '';
    } else {
      val = val.replace(/\s+#.*$/, '').replace(/\s+$/, '');
    }
    env[m[1]] = val;
  }
  return env;
}

function credentials() {
  // Environment wins per key; a key missing there falls back to the .env file.
  const file = envFile();
  const fromFile = fs.existsSync(file) ? parseEnv(fs.readFileSync(file, 'utf8')) : {};
  const id = process.env.WCL_CLIENT_ID || fromFile.WCL_CLIENT_ID;
  const secret = process.env.WCL_CLIENT_SECRET || fromFile.WCL_CLIENT_SECRET;
  if (!id || !secret) {
    const err = new Error(`WCL_CLIENT_ID and WCL_CLIENT_SECRET must be set, in the environment or ${file}`);
    err.code = 'WCL_CREDENTIALS_MISSING';
    throw err;
  }
  return { id, secret };
}

let token;
let tokenExpiresAt = 0;
let tokenPromise = null;

function clearToken(failedToken) {
  if (failedToken !== undefined && token !== failedToken) return;
  token = undefined;
  tokenExpiresAt = 0;
}

function _resetToken() {
  clearToken();
  tokenPromise = null;
}

function _configure({ fetch: fetchFn, sleep, now, tokenUrl: tokenUrl_, apiUrl: apiUrl_ } = {}) {
  if (fetchFn !== undefined) fetchImpl = fetchFn;
  if (sleep !== undefined) sleepImpl = sleep;
  if (now !== undefined) nowImpl = now;
  if (tokenUrl_ !== undefined) tokenUrlOverride = tokenUrl_;
  if (apiUrl_ !== undefined) apiUrlOverride = apiUrl_;
}

async function getToken() {
  if (token && nowImpl() < tokenExpiresAt) return token;
  // Single shared in-flight promise: parallel pool() workers must not stampede
  // the OAuth endpoint when the cached token expires or is rejected.
  if (tokenPromise) return tokenPromise;
  tokenPromise = (async () => {
    const { id, secret } = credentials();
    const res = await fetchImpl(tokenUrl(), {
      method: 'POST',
      headers: { Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=client_credentials',
    });
    if (!res.ok) {
      const err = new Error(`WarcraftLogs token: HTTP ${res.status}`);
      err.code = 'WCL_TOKEN';
      throw err;
    }
    const body = await res.json().catch(() => null);
    if (!body || typeof body.access_token !== 'string' || !body.access_token) {
      const err = new Error('WarcraftLogs token: missing access_token');
      err.code = 'WCL_TOKEN';
      throw err;
    }
    const ttlMs = typeof body.expires_in === 'number' && Number.isFinite(body.expires_in) && body.expires_in > 0
      ? body.expires_in * 1000
      : DEFAULT_TTL_MS;
    // 5-minute safety margin for normal tokens; for very short TTLs cap the
    // margin at half the TTL so the token is still usable briefly in tests.
    const marginMs = Math.min(MARGIN_MS, ttlMs / 2);
    token = body.access_token;
    tokenExpiresAt = nowImpl() + ttlMs - marginMs;
    return token;
  })();
  try {
    return await tokenPromise;
  } finally {
    tokenPromise = null;
  }
}

async function query(graphql, variables, { cache = false } = {}) {
  const file = path.join(CACHE_DIR, `${crypto.createHash('sha1').update(graphql + JSON.stringify(variables)).digest('hex')}.json`);
  if (cache && fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  let retried401 = false;
  for (let attempt = 1; ; attempt++) {
    let res;
    let currentToken;
    try {
      currentToken = await getToken();
      res = await fetchImpl(apiUrl(), {
        method: 'POST',
        headers: { Authorization: `Bearer ${currentToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: graphql, variables }),
      });
    } catch (err) {
      // Transient network failures (ECONNRESET, fetch failed, ...) retry with
      // backoff; credential/token errors are not transient, fail at once.
      if (err && (err.code === 'WCL_CREDENTIALS_MISSING' || err.code === 'WCL_TOKEN')) throw err;
      if (attempt < 4) {
        await sleepImpl(3000 * attempt);
        continue;
      }
      throw err;
    }
    const body = await res.json().catch(() => null);
    if (res.ok && body && !body.errors) {
      if (cache) {
        fs.mkdirSync(CACHE_DIR, { recursive: true });
        fs.writeFileSync(file, JSON.stringify(body.data));
      }
      return body.data;
    }
    if (res.status === 401 && !retried401) {
      retried401 = true;
      clearToken(currentToken);
      attempt--;
      continue;
    }
    if (attempt < 4 && (res.status === 429 || res.status >= 500)) {
      await sleepImpl(3000 * attempt);
      continue;
    }
    if (res.status === 429) throw new Error('WarcraftLogs API points are used up for this hour. Rerun later: finished fights are cached.');
    let detail = JSON.stringify(body?.errors || body).slice(0, 300);
    if (currentToken) detail = detail.split(currentToken).join('');
    throw new Error(`WarcraftLogs HTTP ${res.status}: ${detail}`);
  }
}

const EVENTS = `query ($code: String!, $fight: Int!, $start: Float!, $end: Float!, $filter: String!, $hostility: HostilityType!, $dataType: EventDataType!, $limit: Int!) {
  reportData { report(code: $code) {
    events(fightIDs: [$fight], startTime: $start, endTime: $end, hostilityType: $hostility, dataType: $dataType, filterExpression: $filter, limit: $limit) { data nextPageTimestamp }
  } }
}`;

// Every event of one fight matching `filter`, across pages. Defaults preserve
// collect.js behaviour (disk cache on, 10000-event pages); pass cache:false
// for zero .cache writes, or a smaller limit.
async function events({ code, fight, filter, hostility = 'Friendlies', dataType = 'All', cache = true, limit = 10000 }) {
  const all = [];
  for (let start = fight.startTime; start != null; ) {
    const variables = { code, fight: fight.id, start, end: fight.endTime, filter, hostility, dataType, limit };
    const data = await query(EVENTS, variables, { cache });
    const page = data?.reportData?.report?.events;
    if (!page) break;
    all.push(...(page.data ?? []));
    start = page.nextPageTimestamp ?? null;
  }
  return all;
}

module.exports = { query, events, _resetToken, _configure, _parseEnv: parseEnv };
