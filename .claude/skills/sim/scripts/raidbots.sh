#!/usr/bin/env bash
# raidbots.sh — Raidbots public data fetcher
# Usage: ./raidbots.sh report <report-id>     — fetch sim report results
#        ./raidbots.sh static <data-key>       — fetch static game data
#
# No auth required. Public read-only endpoints.
# RAIDBOTS_URL / RAIDBOTS_STATIC override the defaults (for offline tests).

set -euo pipefail

RAIDBOTS_URL="${RAIDBOTS_URL:-https://www.raidbots.com}"
RAIDBOTS_STATIC="${RAIDBOTS_STATIC:-https://www.raidbots.com/static/data}"
while [[ "$RAIDBOTS_URL" == */ ]]; do RAIDBOTS_URL="${RAIDBOTS_URL%/}"; done
while [[ "$RAIDBOTS_STATIC" == */ ]]; do RAIDBOTS_STATIC="${RAIDBOTS_STATIC%/}"; done

usage() {
  echo "Usage: raidbots.sh <command> <arg>" >&2
  echo "Commands:" >&2
  echo "  report <report-id>  — fetch sim report results" >&2
  echo "  static <data-key>   — fetch static game data" >&2
  echo "Static keys: instances, talents, bonuses, crafting, enchantments," >&2
  echo "  equippable-items, item-conversions, item-curves, item-limit-categories," >&2
  echo "  item-names, item-sets" >&2
}

if [[ $# -lt 2 ]]; then
  usage
  exit 1
fi

command="$1"
arg="$2"

case "$command" in
  report|static) ;;
  *) echo "Unknown command: $command" >&2; usage; exit 1 ;;
esac

if [[ -z "$arg" ]]; then
  echo "Error: Argument for '$command' must not be empty" >&2
  exit 1
fi

# Percent-encode <arg> as a single path segment (safe='') so accents, spaces,
# &, #, ?, / and .. cannot corrupt or inject URL paths.
if ! encoded_arg=$(python3 -c '
import sys, urllib.parse
print(urllib.parse.quote(sys.argv[1], safe=""))
' "$arg"); then
  echo "Error: Failed to encode argument: $arg" >&2
  exit 1
fi

case "$command" in
  report) url="${RAIDBOTS_URL}/reports/${encoded_arg}/data.json" ;;
  static) url="${RAIDBOTS_STATIC}/live/${encoded_arg}.json" ;;
esac

# Fetch to a temp file instead of splitting a combined body+code string:
# single-line and empty bodies are handled without fragile sed edge cases.
body_file=$(mktemp)
trap 'rm -f "$body_file"' EXIT

if ! http_code=$(curl -s --connect-timeout 10 --max-time 30 -o "$body_file" -w "%{http_code}" "$url"); then
  echo "Error: Failed to reach Raidbots at $RAIDBOTS_URL (curl transport error)" >&2
  exit 1
fi
body=$(cat "$body_file")

if [[ ! "$http_code" =~ ^[0-9]+$ ]]; then
  echo "Error: Unexpected curl response (no HTTP status) from Raidbots" >&2
  exit 1
fi

if [[ "$http_code" -ge 400 ]]; then
  echo "Error: Raidbots returned HTTP $http_code" >&2
  if [[ -n "$body" ]]; then
    echo "$body" >&2
  fi
  exit 1
fi

printf '%s\n' "$body" | python3 -m json.tool 2>/dev/null || printf '%s\n' "$body"
