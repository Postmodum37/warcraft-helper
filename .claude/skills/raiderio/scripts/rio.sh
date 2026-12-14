#!/usr/bin/env bash
# rio.sh — Raider.IO API helper
# Usage: ./rio.sh <endpoint> [param=value ...]
# Example: ./rio.sh characters/profile region=us realm=illidan name=Toon fields=mythic_plus_scores_by_season:current
#
# No auth required. Free public API.
# RIO_BASE_URL overrides the default https://raider.io/api/v1 (for offline tests).

set -euo pipefail

BASE_URL="${RIO_BASE_URL:-https://raider.io/api/v1}"
# Strip trailing slashes so `${BASE_URL}/${endpoint}` never doubles them.
while [[ "$BASE_URL" == */ ]]; do BASE_URL="${BASE_URL%/}"; done

if [[ $# -lt 1 ]]; then
  echo "Usage: rio.sh <endpoint> [param=value ...]" >&2
  echo "Endpoints: characters/profile, guilds/profile, mythic-plus/runs, mythic-plus/affixes," >&2
  echo "           mythic-plus/static-data, mythic-plus/season-cutoffs, mythic-plus/score-tiers," >&2
  echo "           raiding/raid-rankings" >&2
  exit 1
fi

endpoint="$1"
shift

# Sanitize the endpoint path: strip leading/trailing slashes, reject empties
# and segments that would corrupt the URL. Valid endpoints such as
# `characters/profile` or `raiding/raid-rankings` pass through untouched.
while [[ "$endpoint" == /* ]]; do endpoint="${endpoint#/}"; done
while [[ "$endpoint" == */ ]]; do endpoint="${endpoint%/}"; done
if [[ -z "$endpoint" || "$endpoint" == *\?* || "$endpoint" == *#* || "$endpoint" == *..* ]]; then
  echo "Error: Invalid endpoint: ${endpoint:-<empty>}" >&2
  exit 1
fi

# Validate + percent-encode the query string. Each arg must be key=value
# (split on the FIRST `=`); both key and value are quoted with safe='' so
# accents, spaces, &, #, ?, + etc. cannot corrupt the query.
for arg in "$@"; do
  if [[ "$arg" != *=* ]]; then
    echo "Error: Malformed query parameter (expected key=value): $arg" >&2
    exit 1
  fi
done

query=""
if [[ $# -gt 0 ]]; then
  if ! query=$(python3 -c '
import sys, urllib.parse
parts = []
for arg in sys.argv[1:]:
    key, _, value = arg.partition("=")
    parts.append(urllib.parse.quote(key, safe="") + "=" + urllib.parse.quote(value, safe=""))
print("&".join(parts))
' "$@"); then
    echo "Error: Failed to encode query parameters" >&2
    exit 1
  fi
fi

url="${BASE_URL}/${endpoint}"
if [[ -n "$query" ]]; then
  url="${url}?${query}"
fi

# Fetch to a temp file instead of splitting a combined body+code string:
# single-line and empty bodies are handled without fragile sed edge cases.
body_file=$(mktemp)
trap 'rm -f "$body_file"' EXIT

if ! http_code=$(curl -s --connect-timeout 10 --max-time 30 -o "$body_file" -w "%{http_code}" "$url"); then
  echo "Error: Failed to reach Raider.IO at $BASE_URL (curl transport error)" >&2
  exit 1
fi
body=$(cat "$body_file")

if [[ ! "$http_code" =~ ^[0-9]+$ ]]; then
  echo "Error: Unexpected curl response (no HTTP status) from Raider.IO" >&2
  exit 1
fi

if [[ "$http_code" -ge 400 ]]; then
  echo "Error: Raider.IO returned HTTP $http_code" >&2
  if [[ -n "$body" ]]; then
    echo "$body" >&2
  fi
  exit 1
fi

printf '%s\n' "$body" | python3 -m json.tool 2>/dev/null || printf '%s\n' "$body"
