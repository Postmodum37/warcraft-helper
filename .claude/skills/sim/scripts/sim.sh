#!/usr/bin/env bash
# sim.sh — SimHammer (sortbek/simcraft) API wrapper
# Usage: ./sim.sh quick-sim <profile-file>
#        ./sim.sh stat-weights <profile-file>
#        ./sim.sh top-gear <profile-file> <items-json-or-file> [items-by-slot-json-or-file]
#        ./sim.sh droptimizer <profile-file> <drop-items-json-or-file>
#        ./sim.sh status <job-id>
#        ./sim.sh result <job-id>
#        ./sim.sh health
#
# top-gear <items-json-or-file> is required: a path to an existing JSON file
# or an inline JSON string yielding a non-empty `selected_items` object
# (either a full config containing "selected_items", or a direct
# {"slot": [indices]} dict). The optional 3rd argument supplies
# `items_by_slot` (JSON file or inline string).
# droptimizer <drop-items-json-or-file> is required: a path to an existing
# JSON file or an inline JSON string yielding a non-empty `drop_items`
# array (either a bare array, or an object containing "drop_items").
# Both are validated BEFORE any contact with SimHammer.
#
# Requires SimHammer Docker running (default: http://localhost:8000)
# SIM_POLL_INTERVAL (default 5) / SIM_MAX_TIMEOUT (default 300) override polling.

set -euo pipefail

# --- Config (.env) ---
# Robust loader: optional `export `, spaces around `=`, single/double quotes,
# inline `#` comments on unquoted values, CRLF. Never clobbers a variable
# that is already set in the environment (notably SIMHAMMER_URL).
# SIM_ENV_FILE overrides the default <sim-dir>/.env location (for tests).
SCRIPT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="${SIM_ENV_FILE:-$SCRIPT_DIR/.env}"
if [[ -f "$ENV_FILE" ]]; then
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    # Trim leading whitespace; skip blanks and comments.
    trimmed="${line#"${line%%[![:space:]]*}"}"
    [[ -z "$trimmed" || "$trimmed" == \#* ]] && continue
    # Optional `export ` prefix.
    if [[ "$trimmed" == export\ * ]]; then
      trimmed="${trimmed#export }"
      trimmed="${trimmed#"${trimmed%%[![:space:]]*}"}"
    fi
    [[ "$trimmed" == *=* ]] || continue
    key="${trimmed%%=*}"
    val="${trimmed#*=}"
    # Trim spaces around key and value.
    key="${key%"${key##*[![:space:]]}"}"
    key="${key#"${key%%[![:space:]]*}"}"
    val="${val#"${val%%[![:space:]]*}"}"
    val="${val%"${val##*[![:space:]]}"}"
    # Only accept valid identifiers, and never clobber an already-set var.
    [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
    if [[ -n "${!key+x}" ]]; then
      continue
    fi
    if [[ "$val" == \"* ]]; then
      val="${val#\"}"
      val="${val%%\"*}"
    elif [[ "$val" == \'* ]]; then
      val="${val#\'}"
      val="${val%%\'*}"
    else
      # Unquoted: strip inline ` #comment`, then trailing whitespace.
      val="${val%%[[:space:]]#*}"
      val="${val%"${val##*[![:space:]]}"}"
    fi
    export "$key=$val"
  done < "$ENV_FILE"
fi

SIMHAMMER_URL="${SIMHAMMER_URL:-http://localhost:8000}"
while [[ "$SIMHAMMER_URL" == */ ]]; do SIMHAMMER_URL="${SIMHAMMER_URL%/}"; done
POLL_INTERVAL="${SIM_POLL_INTERVAL:-5}"
MAX_TIMEOUT="${SIM_MAX_TIMEOUT:-300}"

# --- Helpers ---

die() {
  echo "Error: $*" >&2
  exit 1
}

usage() {
  echo "Usage: sim.sh <command> [args]" >&2
  echo "Commands:" >&2
  echo "  quick-sim <profile-file>     — run a quick DPS sim" >&2
  echo "  stat-weights <profile-file>  — calculate stat weights" >&2
  echo "  top-gear <profile-file> <items-json-or-file> [items-by-slot-json-or-file]" >&2
  echo "                               — find best gear combination (items JSON required)" >&2
  echo "  droptimizer <profile-file> <drop-items-json-or-file>" >&2
  echo "                               — simulate potential drops (drop-items JSON required)" >&2
  echo "  status <job-id>              — check job status" >&2
  echo "  result <job-id>              — fetch raw result" >&2
  echo "  health                       — check SimHammer health" >&2
  exit 1
}

pretty_print() {
  printf '%s\n' "$1" | python3 -m json.tool 2>/dev/null || printf '%s\n' "$1"
}

# Shared HTTP helper. On success sets HTTP_CODE / HTTP_BODY and returns 0;
# on curl transport failure returns 1 (callers die with one clear message).
# Body goes to a temp file so single-line / empty bodies need no sed surgery.
sim_request() {
  local method="$1" path="$2" data="${3:-}"
  local body_file http_code
  body_file=$(mktemp) || return 1
  if [[ "$method" == "POST" ]]; then
    http_code=$(curl -s --connect-timeout 10 --max-time 30 -o "$body_file" \
      -w "%{http_code}" -H "Content-Type: application/json" -d "$data" \
      "${SIMHAMMER_URL}${path}" 2>/dev/null) || { rm -f "$body_file"; return 1; }
  else
    http_code=$(curl -s --connect-timeout 10 --max-time 30 -o "$body_file" \
      -w "%{http_code}" "${SIMHAMMER_URL}${path}" 2>/dev/null) || { rm -f "$body_file"; return 1; }
  fi
  HTTP_CODE="$http_code"
  HTTP_BODY=$(cat "$body_file")
  rm -f "$body_file"
  return 0
}

health_check() {
  if ! sim_request GET "/health"; then
    die "SimHammer is not running at ${SIMHAMMER_URL}. Start the Docker container first."
  fi
  if [[ ! "$HTTP_CODE" =~ ^[0-9]+$ ]]; then
    die "SimHammer health check failed (no HTTP status): $HTTP_BODY"
  fi
  if [[ "$HTTP_CODE" -ge 400 ]]; then
    die "SimHammer health check failed (HTTP $HTTP_CODE): $HTTP_BODY"
  fi
  printf '%s' "$HTTP_BODY"
}

submit_sim() {
  local endpoint="$1" payload="$2"
  if ! sim_request POST "$endpoint" "$payload"; then
    die "Failed to reach SimHammer at ${SIMHAMMER_URL} (curl transport error)"
  fi
  if [[ "$HTTP_CODE" -ge 400 ]]; then
    die "Sim submission failed (HTTP $HTTP_CODE): $HTTP_BODY"
  fi
  printf '%s' "$HTTP_BODY"
}

poll_job() {
  local job_id="$1"
  # Max polls derived from timeout/interval (intervals may be fractional).
  local max_polls attempt=0
  max_polls=$(python3 -c '
import sys, math
interval = float(sys.argv[1]); timeout = float(sys.argv[2])
print(max(1, math.ceil(timeout / interval)) if interval > 0 else 1)
' "$POLL_INTERVAL" "$MAX_TIMEOUT" 2>/dev/null) || max_polls=1

  while (( attempt < max_polls )); do
    if ! sim_request GET "/api/sim/${job_id}"; then
      die "Failed to reach SimHammer at ${SIMHAMMER_URL} while polling job ${job_id}"
    fi
    if [[ "$HTTP_CODE" -ge 400 ]]; then
      die "Failed to poll job ${job_id} (HTTP $HTTP_CODE): $HTTP_BODY"
    fi

    local status progress stage
    status=$(printf '%s' "$HTTP_BODY" | python3 -c "import sys,json; print(json.load(sys.stdin).get('status','unknown'))" 2>/dev/null) || status="unknown"
    progress=$(printf '%s' "$HTTP_BODY" | python3 -c "import sys,json; print(json.load(sys.stdin).get('progress',0))" 2>/dev/null) || progress="0"
    stage=$(printf '%s' "$HTTP_BODY" | python3 -c "import sys,json; print(json.load(sys.stdin).get('progress_stage','') or '')" 2>/dev/null) || stage=""

    case "$status" in
      done)
        printf '%s' "$HTTP_BODY"
        return 0
        ;;
      failed)
        local error_msg
        error_msg=$(printf '%s' "$HTTP_BODY" | python3 -c "import sys,json; print(json.load(sys.stdin).get('error','Unknown error'))" 2>/dev/null) || error_msg="Unknown error"
        die "Simulation failed: $error_msg"
        ;;
      pending|running)
        local progress_info="${progress}%"
        [[ -n "$stage" ]] && progress_info="${progress_info} (${stage})"
        echo "Polling... status=${status} progress=${progress_info}" >&2
        attempt=$((attempt + 1))
        if (( attempt < max_polls )); then
          sleep "$POLL_INTERVAL"
        fi
        ;;
      *)
        die "Unknown job status: $status"
        ;;
    esac
  done

  die "Simulation timed out after ${MAX_TIMEOUT}s (job: ${job_id})"
}

fetch_status() {
  local job_id="$1"
  if ! sim_request GET "/api/sim/${job_id}"; then
    die "Failed to reach SimHammer at ${SIMHAMMER_URL} (curl transport error)"
  fi
  if [[ "$HTTP_CODE" -ge 400 ]]; then
    die "Failed to fetch status for job ${job_id} (HTTP $HTTP_CODE): $HTTP_BODY"
  fi
  pretty_print "$HTTP_BODY"
}

fetch_result() {
  local job_id="$1"
  if ! sim_request GET "/api/sim/${job_id}/raw"; then
    die "Failed to reach SimHammer at ${SIMHAMMER_URL} (curl transport error)"
  fi
  if [[ "$HTTP_CODE" -ge 400 ]]; then
    die "Failed to fetch result for job ${job_id} (HTTP $HTTP_CODE): $HTTP_BODY"
  fi
  pretty_print "$HTTP_BODY"
}

read_profile() {
  local profile_file="$1"
  [[ -f "$profile_file" ]] || die "Profile file not found: $profile_file"
  cat "$profile_file"
}

# build_payload <sim_type> <simc_input> [extra-json-or-file] [items-by-slot-json-or-file]
# sim_type: quick | stat_weights | top_gear | droptimizer.
# top_gear/droptimizer payloads never carry `sim_type`; their required JSON
# arguments are validated here and any failure exits non-zero before contact.
build_payload() {
  local sim_type="$1" simc_input="$2" extra1="${3:-}" extra2="${4:-}"
  SIMC_INPUT="$simc_input" SIM_TYPE="$sim_type" EXTRA1="$extra1" EXTRA2="$extra2" \
  python3 - <<'PY'
import json, os, sys

def fail(msg):
    print(f"Error: {msg}", file=sys.stderr)
    sys.exit(1)

def load_arg(raw, what):
    """Read a JSON file path or parse an inline JSON string."""
    if raw is None or raw == "":
        fail(f"{what} is required (JSON file path or inline JSON string)")
    text = raw
    if os.path.isfile(raw):
        try:
            with open(raw, encoding="utf-8") as fh:
                text = fh.read()
        except OSError as exc:
            fail(f"cannot read {what} file '{raw}': {exc}")
    try:
        return json.loads(text)
    except (ValueError, TypeError):
        fail(f"{what} is not valid JSON: {raw[:120]!r}")

def is_int(v):
    return isinstance(v, int) and not isinstance(v, bool)

def validate_selected(value, what="selected_items"):
    if not isinstance(value, dict) or not value:
        fail(f"{what} must be a non-empty object mapping slot -> [indices]")
    for slot, indices in value.items():
        if (not isinstance(indices, list) or not indices
                or not all(is_int(i) for i in indices)):
            fail(f"{what}[{slot!r}] must be a non-empty array of integers")
    return value

def validate_items_by_slot(value):
    if value is not None and not isinstance(value, dict):
        fail("items_by_slot must be an object mapping slot -> [items] or null")
    return value

def validate_drop_items(value):
    if not isinstance(value, list) or not value:
        fail("drop_items must be a non-empty array of items")
    if not all(isinstance(item, dict) for item in value):
        fail("drop_items must be an array of item objects")
    return value

SIMC_INPUT = os.environ["SIMC_INPUT"]
SIM_TYPE = os.environ["SIM_TYPE"]
EXTRA1 = os.environ.get("EXTRA1", "")
EXTRA2 = os.environ.get("EXTRA2", "")

payload = {
    "simc_input": SIMC_INPUT,
    "iterations": 10000,
    "fight_style": "Patchwerk",
    "target_error": 0.1,
    "desired_targets": 1,
    "max_time": 300,
    "threads": 0,
}
SIM_OPTION_KEYS = ("iterations", "fight_style", "target_error",
                   "desired_targets", "max_time", "threads", "talents")

if SIM_TYPE in ("quick", "stat_weights"):
    payload["sim_type"] = SIM_TYPE

elif SIM_TYPE == "top_gear":
    if not EXTRA1:
        fail("top-gear requires <items-json-or-file> with non-empty selected_items")
    data = load_arg(EXTRA1, "top-gear items")
    if isinstance(data, dict) and "selected_items" in data:
        payload["selected_items"] = validate_selected(data["selected_items"])
        for key in SIM_OPTION_KEYS + ("items_by_slot", "copy_enchants", "max_upgrade"):
            if key in data:
                payload[key] = data[key]
        if "items_by_slot" in payload:
            validate_items_by_slot(payload["items_by_slot"])
    elif isinstance(data, dict):
        payload["selected_items"] = validate_selected(data)
    else:
        fail("top-gear items must be a selected_items object or a config "
             "object containing \"selected_items\"")
    if EXTRA2:
        extra = load_arg(EXTRA2, "top-gear items_by_slot")
        if isinstance(extra, dict) and "items_by_slot" in extra:
            payload["items_by_slot"] = validate_items_by_slot(extra["items_by_slot"])
        else:
            payload["items_by_slot"] = validate_items_by_slot(extra)

elif SIM_TYPE == "droptimizer":
    if not EXTRA1:
        fail("droptimizer requires <drop-items-json-or-file> with non-empty drop_items")
    data = load_arg(EXTRA1, "droptimizer drop items")
    if isinstance(data, list):
        payload["drop_items"] = validate_drop_items(data)
    elif isinstance(data, dict) and "drop_items" in data:
        payload["drop_items"] = validate_drop_items(data["drop_items"])
        for key in SIM_OPTION_KEYS + ("max_upgrade", "copy_enchants"):
            if key in data:
                payload[key] = data[key]
    else:
        fail("droptimizer drop items must be a non-empty array or an object "
             "containing a non-empty \"drop_items\" array")

else:
    fail(f"unknown sim_type: {SIM_TYPE}")

print(json.dumps(payload))
PY
}

# run_sim <label> <endpoint> <sim_type> <profile_file> [extra...]
# Validates profile + payload BEFORE the health check, then submits and polls.
run_sim() {
  local label="$1" endpoint="$2" sim_type="$3" profile_file="$4"
  shift 4

  local simc_input payload submit_response job_id result
  simc_input=$(read_profile "$profile_file")
  payload=$(build_payload "$sim_type" "$simc_input" "$@")

  health_check >/dev/null
  echo "SimHammer is healthy. Submitting ${label}..." >&2

  submit_response=$(submit_sim "$endpoint" "$payload")
  job_id=$(printf '%s' "$submit_response" | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])" 2>/dev/null) || \
    die "Failed to parse job ID from response: $submit_response"
  [[ -n "$job_id" ]] || die "Failed to parse job ID from response: $submit_response"
  echo "Job submitted: ${job_id}" >&2

  result=$(poll_job "$job_id")
  pretty_print "$result"
}

# --- Main ---

if [[ $# -lt 1 ]]; then
  usage
fi

command="$1"
shift

case "$command" in
  health)
    body=$(health_check)
    printf '%s\n' "$body" | python3 -m json.tool 2>/dev/null || printf '%s\n' "$body"
    ;;

  status)
    [[ $# -ge 1 ]] || die "Usage: sim.sh status <job-id>"
    fetch_status "$1"
    ;;

  result)
    [[ $# -ge 1 ]] || die "Usage: sim.sh result <job-id>"
    fetch_result "$1"
    ;;

  quick-sim)
    [[ $# -ge 1 ]] || die "Usage: sim.sh quick-sim <profile-file>"
    run_sim "quick sim" "/api/sim" "quick" "$1"
    ;;

  stat-weights)
    [[ $# -ge 1 ]] || die "Usage: sim.sh stat-weights <profile-file>"
    run_sim "stat weights sim" "/api/sim" "stat_weights" "$1"
    ;;

  top-gear)
    if [[ $# -lt 2 ]]; then
      echo "Error: Usage: sim.sh top-gear <profile-file> <items-json-or-file> [items-by-slot-json-or-file]" >&2
      exit 1
    fi
    run_sim "top gear sim" "/api/top-gear/sim" "top_gear" "$1" "$2" "${3:-}"
    ;;

  droptimizer)
    if [[ $# -lt 2 ]]; then
      echo "Error: Usage: sim.sh droptimizer <profile-file> <drop-items-json-or-file>" >&2
      exit 1
    fi
    run_sim "droptimizer sim" "/api/droptimizer/sim" "droptimizer" "$1" "$2"
    ;;

  *)
    echo "Unknown command: $command" >&2
    usage
    ;;
esac
