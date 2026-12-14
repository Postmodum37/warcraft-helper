#!/usr/bin/env bash
# wcl.sh — WarcraftLogs GraphQL API helper
# Usage: ./wcl.sh 'GRAPHQL_QUERY' ['{"var":"value"}']
# Handles OAuth token caching and query execution.

set -euo pipefail

TOKEN_TTL=3500  # fallback TTL (seconds) when OAuth omits expires_in
TOKEN_URL="${WCL_TOKEN_URL:-https://www.warcraftlogs.com/oauth/token}"
API_URL="${WCL_API_URL:-https://www.warcraftlogs.com/api/v2/client}"

# Per-user state dir (never a shared /tmp file): holds the keyed token cache.
STATE_DIR="${XDG_STATE_HOME:-${HOME:-}/.local/state}/warcraft-helper"
CACHE_FILE=""
TOKEN_FROM_CACHE=0
GOT_TOKEN=""

# --- Load credentials ---
# Env vars take precedence per key; a missing key is filled from the .env
# file (WCL_ENV_FILE override, default ../.env relative to this script).
# Parsing is done in python3 so quoting, `export `, inline comments, CRLF and
# a missing trailing newline are all handled without aborting under set -e.
# Only WCL_CLIENT_ID / WCL_CLIENT_SECRET are ever loaded from the file.
load_credentials() {
  local env_file="${WCL_ENV_FILE:-$(dirname "$0")/../.env}"

  if [[ -n "${WCL_CLIENT_ID:-}" && -n "${WCL_CLIENT_SECRET:-}" ]]; then
    return 0
  fi

  if [[ -f "$env_file" ]]; then
    local parsed=""
    parsed=$(python3 - "$env_file" <<'PYEOF' || true
import base64, re, sys

path = sys.argv[1]
try:
    with open(path, encoding="utf-8", errors="replace") as fh:
        text = fh.read()
except OSError:
    sys.exit(0)

allowed = {"WCL_CLIENT_ID", "WCL_CLIENT_SECRET"}
values = {}
for raw in text.splitlines():
    line = raw.lstrip()
    if not line or line.startswith("#"):
        continue
    line = re.sub(r"^export\s+", "", line)
    m = re.match(r"^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$", line)
    if not m:
        continue
    key, val = m.group(1), m.group(2)
    if key not in allowed:
        continue
    if val[:1] in ("'", '"'):
        quote = val[0]
        out = []
        closed = False
        i = 1
        while i < len(val):
            ch = val[i]
            if quote == '"' and ch == "\\" and i + 1 < len(val) and val[i + 1] in ('"', "\\"):
                out.append(val[i + 1])
                i += 2
                continue
            if ch == quote:
                closed = True
                break
            out.append(ch)
            i += 1
        val = "".join(out)
    elif val.startswith("#"):
        val = ""
    else:
        val = re.sub(r"\s+#.*$", "", val).rstrip()
    values[key] = val

for key in ("WCL_CLIENT_ID", "WCL_CLIENT_SECRET"):
    if key in values:
        print(key + "\t" + base64.b64encode(values[key].encode()).decode())
PYEOF
)

    if [[ -n "$parsed" ]]; then
      local key b64 val
      while IFS=$'\t' read -r key b64; do
        [[ -z "${key:-}" ]] && continue
        # Never overwrite a var already set in the environment.
        if [[ -z "${!key:-}" ]]; then
          val=$(printf '%s' "$b64" | base64 -d)
          printf -v "$key" '%s' "$val"
          export "$key"
        fi
      done <<< "$parsed"
    fi
  fi

  if [[ -z "${WCL_CLIENT_ID:-}" || -z "${WCL_CLIENT_SECRET:-}" ]]; then
    echo "Error: WCL_CLIENT_ID and WCL_CLIENT_SECRET must be set (env vars or .env file)" >&2
    exit 1
  fi
}

# --- Token cache ---
token_cache_file() {
  local key_hash
  key_hash=$(printf '%s' "${WCL_CLIENT_ID}" | python3 -c 'import sys, hashlib; print(hashlib.sha256(sys.stdin.read().encode()).hexdigest()[:32])')
  echo "${STATE_DIR}/wcl-token-${key_hash}.cache"
}

init_token_cache() {
  (umask 077 && mkdir -p "$STATE_DIR")
  chmod 700 "$STATE_DIR"
  CACHE_FILE=$(token_cache_file)
}

invalidate_token_cache() {
  rm -f "$CACHE_FILE"
}

# Echoes the cached token and returns 0 when a fresh one is cached; corrupt,
# empty or expired cache files are a miss.
read_cached_token() {
  [[ -f "$CACHE_FILE" ]] || return 1
  local expiry="" cached=""
  {
    IFS= read -r expiry || true
    IFS= read -r cached || true
  } < "$CACHE_FILE"
  [[ "$expiry" =~ ^[0-9]+$ && -n "$cached" ]] || return 1
  local now
  now=$(date +%s)
  (( now < expiry )) || return 1
  printf '%s' "$cached"
}

# Split a curl response captured with -w '\n%{http_code}' into globals
# RESP_BODY / RESP_CODE. Parameter expansion, not `sed '$d'`, so an empty or
# single-line body (no trailing newline) is handled correctly.
split_response() {
  RESP_CODE="${1##*$'\n'}"
  if [[ "$1" == *$'\n'* ]]; then
    RESP_BODY="${1%$'\n'*}"
  else
    RESP_BODY=""
    RESP_CODE=""
  fi
}

# curl config on stdin (-K -) keeps credentials out of `ps` argv listings.
basic_auth_config() {
  local b64
  b64=$(printf '%s:%s' "$WCL_CLIENT_ID" "$WCL_CLIENT_SECRET" | base64 | tr -d '\n\r')
  printf 'header = "Authorization: Basic %s"\n' "$b64"
}

bearer_auth_config() {
  printf 'header = "Authorization: Bearer %s"\n' "$1"
}

# Mint a fresh token, cache it atomically (0600 temp file in the state dir,
# then mv), and echo it. On failure only the HTTP status and OAuth error
# code are reported — never the response body or credentials.
fetch_fresh_token() {
  local raw=""
  if ! raw=$(basic_auth_config | curl -s -K - \
      --connect-timeout 10 --max-time 30 \
      -H "Content-Type: application/x-www-form-urlencoded" \
      -d grant_type=client_credentials \
      -w $'\n%{http_code}' \
      "$TOKEN_URL"); then
    echo "Error: Failed to obtain access token (request failed)" >&2
    exit 1
  fi
  split_response "$raw"

  if [[ "$RESP_CODE" != "200" ]]; then
    local err_code=""
    err_code=$(printf '%s' "$RESP_BODY" | python3 -c "
import json, re, sys
try:
    data = json.load(sys.stdin)
except Exception:
    data = None
code = data.get('error') if isinstance(data, dict) else None
print(code if isinstance(code, str) and re.fullmatch(r'[A-Za-z0-9_.-]+', code) else '')
" 2>/dev/null || true)
    if [[ -n "$err_code" ]]; then
      echo "Error: Failed to obtain access token (HTTP $RESP_CODE: $err_code)" >&2
    else
      echo "Error: Failed to obtain access token (HTTP $RESP_CODE)" >&2
    fi
    exit 1
  fi

  local parsed=""
  if ! parsed=$(printf '%s' "$RESP_BODY" | TOKEN_TTL="$TOKEN_TTL" python3 -c "
import json, os, sys, time
try:
    data = json.load(sys.stdin)
except Exception:
    sys.exit(1)
token = data.get('access_token') if isinstance(data, dict) else None
if not isinstance(token, str) or not token:
    sys.exit(1)
now = int(time.time())
expires_in = data.get('expires_in')
if isinstance(expires_in, bool) or not isinstance(expires_in, (int, float)) or expires_in <= 0:
    expiry = now + int(os.environ.get('TOKEN_TTL', '3500'))
else:
    ttl = int(expires_in)
    margin = 300 if ttl > 300 else 30
    expiry = now + max(0, ttl - margin)
print(str(expiry) + '\t' + token)
" 2>/dev/null); then
    echo "Error: Failed to obtain access token (HTTP $RESP_CODE)" >&2
    exit 1
  fi

  local expiry="${parsed%%$'\t'*}"
  local token="${parsed#*$'\t'}"

  local tmp=""
  tmp=$(mktemp "${STATE_DIR}/.wcl-token.XXXXXX")
  if ! (umask 077 && printf '%s\n%s\n' "$expiry" "$token" > "$tmp"); then
    rm -f "$tmp"
    echo "Error: Failed to cache access token" >&2
    exit 1
  fi
  chmod 600 "$tmp"
  mv -f "$tmp" "$CACHE_FILE"
  GOT_TOKEN="$token"
}

# Sets GOT_TOKEN and TOKEN_FROM_CACHE in the caller (no command substitution,
# whose subshell would swallow the globals).
get_token() {
  local cached=""
  TOKEN_FROM_CACHE=0
  if cached=$(read_cached_token); then
    TOKEN_FROM_CACHE=1
    GOT_TOKEN="$cached"
    return 0
  fi
  fetch_fresh_token
}

# --- Execute query ---
# Echoes the response body on success. Returns non-zero (message on stderr)
# on transport errors, HTTP >= 400, or a 200 body with top-level `errors`.
run_query_once() {
  local token="$1" payload="$2"
  local raw=""
  if ! raw=$(bearer_auth_config "$token" | curl -s -K - \
      --connect-timeout 10 --max-time 30 \
      -X POST \
      -H "Content-Type: application/json" \
      -H "Accept: application/json" \
      -d "$payload" \
      -w $'\n%{http_code}' \
      "$API_URL"); then
    echo "Error: API request failed" >&2
    return 1
  fi
  split_response "$raw"
  # Body plus a final line holding the HTTP code; the caller re-splits,
  # because globals set in this subshell would not reach it.
  printf '%s\n%s' "$RESP_BODY" "$RESP_CODE"
}

run_query() {
  local query="$1"
  local variables="${2:-null}"

  # Build JSON payload safely via python3 stdin to avoid quoting issues
  local payload
  if [[ "$variables" == "null" ]]; then
    payload=$(printf '%s' "$query" | python3 -c "
import sys, json
q = sys.stdin.read()
print(json.dumps({'query': q}))
")
  else
    payload=$(printf '%s\n---VARS---\n%s' "$query" "$variables" | python3 -c "
import sys, json
parts = sys.stdin.read().split('---VARS---')
q = parts[0].strip()
v = json.loads(parts[1].strip())
print(json.dumps({'query': q, 'variables': v}))
")
  fi

  get_token
  local token="$GOT_TOKEN"
  local from_cache="$TOKEN_FROM_CACHE"

  local combined=""
  if ! combined=$(run_query_once "$token" "$payload"); then
    return 1
  fi
  split_response "$combined"
  local body="$RESP_BODY"
  local code="$RESP_CODE"

  # Retry once with a fresh token on 401 (always), or on 404 when the token
  # came from cache (stale cached token presented as not-found). Never loop.
  if [[ "$code" == "401" ]] || { [[ "$code" == "404" ]] && [[ "$from_cache" == "1" ]]; }; then
    invalidate_token_cache
    get_token
    token="$GOT_TOKEN"
    if ! combined=$(run_query_once "$token" "$payload"); then
      return 1
    fi
    split_response "$combined"
    body="$RESP_BODY"
    code="$RESP_CODE"
  fi

  if [[ ! "$code" =~ ^[0-9]+$ ]]; then
    echo "Error: API request failed" >&2
    return 1
  fi

  if (( code >= 400 )); then
    echo "Error: API returned HTTP $code" >&2
    [[ -n "$body" ]] && echo "$body" >&2
    return 1
  fi

  # HTTP 200 with GraphQL errors is a failure, not a result.
  if printf '%s' "$body" | python3 -c "
import json, sys
try:
    data = json.load(sys.stdin)
except Exception:
    sys.exit(1)
sys.exit(0 if isinstance(data, dict) and data.get('errors') else 1)
" 2>/dev/null; then
    echo "$body" >&2
    return 1
  fi

  echo "$body"
}

# --- Main ---
if [[ $# -lt 1 ]]; then
  echo "Usage: wcl.sh 'GRAPHQL_QUERY' ['{\"variables\": \"json\"}']" >&2
  exit 1
fi

load_credentials
init_token_cache
result=$(run_query "$1" "${2:-null}")

# Pretty-print
echo "$result" | python3 -m json.tool 2>/dev/null || echo "$result"
