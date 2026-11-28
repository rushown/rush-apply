#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
#  rushapply — one command to run the whole pipeline on this machine:
#
#    1. starts the local LLM  (local-llm/, Claude-compatible API on :8090)
#    2. starts RushApply      (API :8080, web UI :3000) wired to that LLM only
#    3. resets the job pool   (unsent drafts + old jobs removed, fresh scrape)
#    4. prepares a tailored CV + cover letter for the newest jobs that match
#       your CV, using the local LLM — each lands on your dashboard as a draft
#
#  Nothing is sent to employers: you review each draft, submit it on the
#  employer's site, then click "I submitted it". Jobs stay as they are until
#  the next run (the 5-hourly scraper is off in this mode).
#
#  Usage:  rushapply --email you@example.com [--limit 20|all] [--min-match 30] [--only tech|kw,kw] [--exit]
#          --keep-drafts  only add new listings; don't delete unsent drafts or old jobs
#          --schedule daily|"<systemd OnCalendar>"|off|status
#                   run by itself (systemd user timer) with the other options given, plus
#                   --exit --keep-drafts. No terminal or Claude needed; logs in .autoapply/logs
#          --only  keep jobs whose title has a keyword (or level, e.g. intern); 'tech' = interns + web/software/tech roles (preset in backend/src/services/planner.ts)
#          --exclude  drop jobs whose title has a keyword (tech preset drops sales, director, …)
#  Defaults can live in rush-apply/.autoapply.env (RUSHAPPLY_EMAIL=…, LIMIT=…, MIN_MATCH=…)
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

APP_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/.." && pwd)"
LLM_DIR="${LLM_DIR:-$APP_DIR/local-llm}"
RUN_DIR="$APP_DIR/.autoapply"
LOG_DIR="$RUN_DIR/logs"

# shellcheck disable=SC1091
[ -f "$APP_DIR/.autoapply.env" ] && set -a && . "$APP_DIR/.autoapply.env" && set +a

EMAIL="${RUSHAPPLY_EMAIL:-}"
LIMIT="${LIMIT:-20}"
MIN_MATCH="${MIN_MATCH:-30}"
ONLY="${ONLY:-}"
EXCLUDE="${EXCLUDE:-}"
KEEP_RUNNING=1
KEEP_DRAFTS=0
SCHEDULE=""
LLM_PORT="${LLM_GATEWAY_PORT:-8090}"
API_PORT=8080
WEB_PORT=3000

usage() { sed -n '2,23p' "$0" | sed -E 's/^# ?//'; exit "${1:-0}"; }
while [ $# -gt 0 ]; do
  case "$1" in
    --email)     EMAIL="$2"; shift 2 ;;
    --limit)     LIMIT="$2"; shift 2 ;;
    --min-match) MIN_MATCH="$2"; shift 2 ;;
    --only)      ONLY="$2"; shift 2 ;;
    --exclude)   EXCLUDE="$2"; shift 2 ;;
    --exit)      KEEP_RUNNING=0; shift ;;
    --keep-drafts) KEEP_DRAFTS=1; shift ;;
    --schedule)  SCHEDULE="$2"; shift 2 ;;
    -h|--help)   usage 0 ;;
    *) echo "Unknown option: $1"; usage 1 ;;
  esac
done
[ "$LIMIT" = "all" ] && LIMIT=0

# ── Scheduling: a systemd user timer runs this script by itself ─────────────
if [ -n "$SCHEDULE" ]; then
  UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
  UNIT=rushapply-autopilot
  case "$SCHEDULE" in
    off)
      systemctl --user disable --now "$UNIT.timer" 2>/dev/null || true
      rm -f "$UNIT_DIR/$UNIT.service" "$UNIT_DIR/$UNIT.timer"
      systemctl --user daemon-reload
      echo "Schedule removed."; exit 0 ;;
    status)
      systemctl --user list-timers "$UNIT.timer" --all --no-pager || true
      echo; systemctl --user status "$UNIT.service" --no-pager -n 5 2>/dev/null || true
      exit 0 ;;
    daily) CAL="*-*-* 09:00:00" ;;
    *) CAL="$SCHEDULE" ;;
  esac
  systemd-analyze calendar "$CAL" >/dev/null 2>&1 || { echo "Invalid schedule: $CAL (try daily, or e.g. 'Mon..Fri 08:30')"; exit 1; }
  [ -n "$EMAIL" ] || { echo "Pass --email (or set RUSHAPPLY_EMAIL in .autoapply.env) so the timer knows which account"; exit 1; }
  q() { printf '%q' "$1"; }
  ARGS="--email $(q "$EMAIL") --limit $(q "${LIMIT/#0/all}") --min-match $(q "$MIN_MATCH") --exit --keep-drafts"
  [ -n "$ONLY" ] && ARGS+=" --only $(q "$ONLY")"
  [ -n "$EXCLUDE" ] && ARGS+=" --exclude $(q "$EXCLUDE")"
  mkdir -p "$UNIT_DIR" "$LOG_DIR"
  cat >"$UNIT_DIR/$UNIT.service" <<UNITEOF
[Unit]
Description=RushApply autopilot (local LLM, prepares drafts)

[Service]
Type=oneshot
WorkingDirectory=$APP_DIR
Environment=PATH=$PATH
ExecStart=/bin/bash -c 'exec $(q "$APP_DIR/scripts/autoapply.sh") $ARGS >>$(q "$LOG_DIR/scheduled.log") 2>&1'
TimeoutStartSec=12h
UNITEOF
  cat >"$UNIT_DIR/$UNIT.timer" <<UNITEOF
[Unit]
Description=Run the RushApply autopilot on a schedule

[Timer]
OnCalendar=$CAL
Persistent=true

[Install]
WantedBy=timers.target
UNITEOF
  systemctl --user daemon-reload
  systemctl --user enable --now "$UNIT.timer"
  echo "Scheduled: $CAL  →  rushapply $ARGS"
  echo "Next run:  $(systemctl --user show "$UNIT.timer" -p NextElapseUSecRealtime --value)"
  echo "Logs:      $LOG_DIR/scheduled.log   ·  status: rushapply --schedule status  ·  stop: rushapply --schedule off"
  if [ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null)" != yes ]; then
    echo "Note: it runs while you're logged in. To run even when logged out: loginctl enable-linger $USER"
  fi
  exit 0
fi

c_dim=$'\e[2m'; c_ok=$'\e[32m'; c_err=$'\e[31m'; c_hi=$'\e[1m'; c_off=$'\e[0m'
say()  { echo "${c_hi}▸${c_off} $*"; }
ok()   { echo "  ${c_ok}✓${c_off} $*"; }
die()  { echo "  ${c_err}✗${c_off} $*" >&2; exit 1; }

[ -n "$EMAIL" ] || die "Which account? Pass --email you@example.com (or set RUSHAPPLY_EMAIL in .autoapply.env)"
[[ "$LIMIT" =~ ^[0-9]+$ ]] || die "--limit must be a number or 'all'"
[[ "$MIN_MATCH" =~ ^[0-9]+$ ]] || die "--min-match must be 0–100"
command -v jq >/dev/null || die "jq is required (sudo dnf install jq)"
[ -x "$LLM_DIR/start.sh" ] || die "Local LLM not found at $LLM_DIR"
[ -x "$LLM_DIR/bin/llama-server" ] && [ -f "$LLM_DIR/.api-key" ] \
  || die "Local LLM not set up — run: $LLM_DIR/setup.sh"

for port in "$LLM_PORT" "$API_PORT" "$WEB_PORT"; do
  if ss -ltn "sport = :$port" | grep -q LISTEN; then
    die "Port $port is already in use — stop whatever is running there (e.g. 'npm run dev') and retry"
  fi
done

mkdir -p "$LOG_DIR"
PIDS=()
cleanup() {
  echo; say "Stopping servers"
  for pid in "${PIDS[@]}"; do kill -TERM -- "-$pid" 2>/dev/null || true; done
  wait 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# Start a command in its own process group so cleanup takes down its children too
spawn() { local log="$1"; shift; setsid "$@" >"$log" 2>&1 & PIDS+=("$!"); }

wait_for() {  # url, name, seconds
  for _ in $(seq 1 "$3"); do
    curl -sf -o /dev/null "$1" && return 0
    sleep 1
  done
  die "$2 did not come up in $3s — see $LOG_DIR"
}

# ── 1. Local LLM ─────────────────────────────────────────────────────────────
say "Starting local LLM ${c_dim}($LLM_DIR)${c_off}"
spawn "$LOG_DIR/llm.log" "$LLM_DIR/start.sh"
wait_for "http://127.0.0.1:$LLM_PORT/health" "Local LLM" 180
LLM_KEY="$(cat "$LLM_DIR/.api-key")"
LLM_MODEL="$(curl -s -H "x-api-key: $LLM_KEY" "http://127.0.0.1:$LLM_PORT/v1/models" | jq -r '.data[0].id')"
ok "Claude-compatible API on http://127.0.0.1:$LLM_PORT  (model: $LLM_MODEL)"

# ── 2. RushApply ─────────────────────────────────────────────────────────────
say "Starting RushApply"
INTERNAL_KEY="$(openssl rand -hex 32)"   # fresh per run, never written to disk
spawn "$LOG_DIR/backend.log" env -C "$APP_DIR" \
  ANTHROPIC_BASE_URL="http://127.0.0.1:$LLM_PORT" ANTHROPIC_API_KEY="$LLM_KEY" \
  ANTHROPIC_MODEL="$LLM_MODEL" AI_PROVIDERS="anthropic" AI_TIMEOUT_MS=900000 \
  INTERNAL_API_KEY="$INTERNAL_KEY" DISABLE_SCRAPER=true \
  npm run dev --workspace=backend
spawn "$LOG_DIR/frontend.log" env -C "$APP_DIR" npm run dev --workspace=frontend
wait_for "http://127.0.0.1:$API_PORT/api/health" "RushApply API" 90
wait_for "http://localhost:$WEB_PORT/" "RushApply web" 60
ok "API http://localhost:$API_PORT · Web http://localhost:$WEB_PORT  ${c_dim}(AI: local LLM only, no cloud fallback)${c_off}"

api() {  # method path [json] — internal endpoints, long timeout for LLM work
  curl -s -m 1800 -X "$1" -H "x-api-key: $INTERNAL_KEY" -H 'Content-Type: application/json' \
    ${3:+-d "$3"} -w '\n%{http_code}' "http://127.0.0.1:$API_PORT/api/internal$2"
}
split() { BODY="$(sed '$d' <<<"$1")"; CODE="$(tail -n1 <<<"$1")"; }

# ── 3. Reset jobs + fresh scrape ─────────────────────────────────────────────
if [ "$KEEP_DRAFTS" = 1 ]; then
  say "Scraping new listings ${c_dim}(keeping existing jobs and drafts)${c_off}"
  split "$(api POST /refresh-jobs '{"keepDrafts":true}')"
  [ "$CODE" = 200 ] || die "Refresh failed ($CODE): $BODY"
  ok "$(jq -r '"job pool \(.before) → \(.jobs) (new listings added, expired pruned; \(.seconds)s)"' <<<"$BODY")"
else
say "Resetting jobs and scraping fresh listings"
split "$(api POST /refresh-jobs)"
[ "$CODE" = 200 ] || die "Refresh failed ($CODE): $BODY"
if [ "$(jq -r '.restored' <<<"$BODY")" = true ]; then
  echo "  ${c_err}!${c_off} Job boards returned too few listings (network?) — kept the previous $(jq -r .jobs <<<"$BODY") jobs and drafts"
else
  ok "$(jq -r '"removed \(.removedJobs) old jobs + \(.removedDrafts) unsent drafts → \(.jobs) fresh jobs (\(.seconds)s)"' <<<"$BODY")"
fi
fi

# ── 4. Pick jobs and prepare applications ────────────────────────────────────
say "Choosing jobs for $EMAIL ${c_dim}(newest first, match ≥ ${MIN_MATCH}%, limit ${LIMIT/#0/all}${ONLY:+, roles: ${ONLY:0:40}})${c_off}"
split "$(api POST /auto-apply/plan "$(jq -nc --arg e "$EMAIL" --argjson l "$LIMIT" --argjson m "$MIN_MATCH" --arg o "$ONLY" --arg x "$EXCLUDE" \
  '{email:$e, limit:$l, minMatch:$m, only:($o | split(",") | map(gsub("^\\s+|\\s+$"; "")) | map(select(length > 0))),
  exclude:($x | split(",") | map(gsub("^\\s+|\\s+$"; "")) | map(select(length > 0)))}')")"
[ "$CODE" = 200 ] || die "$(jq -r '.error // empty' <<<"$BODY" 2>/dev/null || echo "$BODY")"
TOTAL="$(jq '.jobs | length' <<<"$BODY")"
ok "$(jq -r '"\(.feed) jobs in feed, \(.eligible) eligible (match ≥ '"$MIN_MATCH"'%'"${ONLY:+, role filter}"')"' <<<"$BODY") → preparing $TOTAL"
[ "$TOTAL" -gt 0 ] || echo "  ${c_dim}Nothing to do — lower --min-match or add skills to your CV${c_off}"

START=$SECONDS; DONE=0; FAILED=0; i=0
while IFS=$'\t' read -r id title company match; do
  i=$((i + 1))
  printf '  [%d/%d] %-48.48s %4s  ' "$i" "$TOTAL" "$title — $company" "$match"
  split "$(api POST /auto-apply/prepare "$(jq -nc --arg e "$EMAIL" --arg j "$id" '{email:$e, jobId:$j}')")"
  if [ "$CODE" = 200 ] || [ "$CODE" = 201 ]; then
    DONE=$((DONE + 1))
    jq -r 'def part(n; ok): if ok == false then [n] else [] end;
           if .created then "\u001b[32m✓\u001b[0m \(.seconds)s"
             + ((part("CV"; .ai.cv) + part("cover letter"; .ai.coverLetter)) as $t
                | if ($t|length) > 0 then " \u001b[33m(template \($t|join(" + ")) — LLM output unusable)\u001b[0m" else "" end)
           else "\u001b[2m· already prepared\u001b[0m" end' <<<"$BODY"
  else
    FAILED=$((FAILED + 1))
    echo "${c_err}✗${c_off} $(jq -r '.error // "error"' <<<"$BODY" 2>/dev/null || echo "HTTP $CODE")"
  fi
done < <(jq -r '.jobs[] | [.id, .title, .company, (if .match == null then "—" else "\(.match)%" end)] | @tsv' <<<"$BODY")

echo
say "Done: $DONE prepared, $FAILED failed in $(( (SECONDS - START) / 60 ))m $(( (SECONDS - START) % 60 ))s"
echo "  Review and submit them at ${c_hi}http://localhost:$WEB_PORT/dashboard${c_off}"
echo "  Logs: $LOG_DIR"

if [ "$KEEP_RUNNING" = 1 ]; then
  echo "  ${c_dim}Servers keep running so you can review — press Ctrl+C to stop.${c_off}"
  wait
fi
