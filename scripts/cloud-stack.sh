#!/usr/bin/env bash
# The local stack inside a Claude Code cloud session: Linux, Docker, no simulator. On a Mac, use the
# commands in README.md ("Screen tests") instead; nothing there needs this script.
#
#   scripts/cloud-stack.sh setup               once per container: Deno, the Supabase CLI, Docker, the stack
#   scripts/cloud-stack.sh db  -- <command>    this checkout's migrations on a fresh database, then the command
#   scripts/cloud-stack.sh run -- <command>    the same, plus this checkout's Edge Functions and local worker
#                                              (stand-in model), the local accounts seeded, then the command
#
#   scripts/cloud-stack.sh db  -- supabase test db
#   scripts/cloud-stack.sh run -- node scripts/acceptance-m7.mjs --local
#
# There is one stack per container and it has fixed ports, so it serves one checkout at a time. `db` and
# `run` take a lock, point the stack at the checkout they are called from (a worktree counts), run the
# command and let go, so several agents in several worktrees can share it. A command is stopped after
# CLOUD_STACK_TIMEOUT seconds (default 1200) so a hung one cannot keep the others out.
#
# Two things differ from a Mac. Containers cannot reach the session's network proxy, so the Edge Functions'
# dependencies are downloaded on the host and copied into the function container's cache. And nothing here
# can build or drive the iOS app: what that leaves unchecked goes in docs/verify/ (see its README).
set -euo pipefail

ROOT="$(git -C "$(pwd)" rev-parse --show-toplevel)"
STATE=/tmp/scribe-cloud-stack
LOCK="$STATE/lock"
SUPABASE_VERSION=3.8.0 # the version .github/workflows/ci.yml installs
EXCLUDE=studio,imgproxy,logflare,vector,supavisor,mailpit,postgres-meta,realtime,edge-runtime
mkdir -p "$STATE"

say() { printf 'cloud-stack: %s\n' "$*" >&2; }

setup() {
  if ! command -v deno >/dev/null; then
    say 'installing Deno'
    curl -fsSL -o "$STATE/deno.zip" https://github.com/denoland/deno/releases/latest/download/deno-x86_64-unknown-linux-gnu.zip
    unzip -oq "$STATE/deno.zip" -d /usr/local/bin
  fi
  if ! command -v supabase >/dev/null; then
    say "installing the Supabase CLI $SUPABASE_VERSION"
    curl -fsSL -o "$STATE/supabase.tgz" "https://github.com/supabase/cli/releases/download/v$SUPABASE_VERSION/supabase_linux_amd64.tar.gz"
    tar -xzf "$STATE/supabase.tgz" -C /usr/local/bin supabase
  fi
  if ! docker ps >/dev/null 2>&1; then
    say 'starting Docker'
    (setsid nohup dockerd >"$STATE/dockerd.log" 2>&1 9>&- </dev/null &)
    for _ in $(seq 30); do docker ps >/dev/null 2>&1 && break; sleep 1; done
    docker ps >/dev/null
  fi
  if ! (cd "$ROOT" && supabase status >/dev/null 2>&1); then
    say 'starting the local Supabase stack'
    (cd "$ROOT" && supabase start -x "$EXCLUDE" >"$STATE/start.log" 2>&1) || { tail -20 "$STATE/start.log" >&2; exit 1; }
  fi
  say 'ready'
}

stop_servers() {
  for name in functions worker; do
    if [ -f "$STATE/$name.pid" ]; then
      kill -- "-$(cat "$STATE/$name.pid")" 2>/dev/null || true
      rm -f "$STATE/$name.pid"
    fi
  done
  docker rm -f supabase_edge_runtime_scribe >/dev/null 2>&1 || true
}

# The function container has no way out to the network, so its dependencies are fetched here and handed over.
warm_function_cache() {
  local dir
  for dir in "$ROOT"/supabase/functions/*/; do
    [ -f "$dir/index.ts" ] || continue
    if [ -f "$dir/deno.json" ]; then deno cache --no-lock --quiet --config "$dir/deno.json" "$dir/index.ts"; else deno cache --no-lock --quiet "$dir/index.ts"; fi
  done
  local image
  image="$(docker images --format '{{.Repository}}:{{.Tag}}' | grep -m1 'edge-runtime' || true)"
  if [ -z "$image" ]; then
    # First time: let the CLI pull the image, then stop the server it started.
    (cd "$ROOT" && timeout 180 supabase functions serve --env-file supabase/functions/local.env >"$STATE/pull.log" 2>&1 9>&- &)
    for _ in $(seq 170); do grep -q 'Serving functions' "$STATE/pull.log" 2>/dev/null && break; sleep 1; done
    pkill -f 'supabase functions serve' 2>/dev/null || true
    docker rm -f supabase_edge_runtime_scribe >/dev/null 2>&1 || true
    image="$(docker images --format '{{.Repository}}:{{.Tag}}' | grep -m1 'edge-runtime')"
  fi
  docker run --rm --entrypoint sh -v supabase_edge_runtime_scribe:/dst -v "${DENO_DIR:-$HOME/.cache/deno}":/src:ro "$image" \
    -c 'mkdir -p /dst/npm /dst/remote; cp -a /src/npm/. /dst/npm/ 2>/dev/null; cp -a /src/remote/. /dst/remote/ 2>/dev/null; true'
}

# Starts a server in a process group of its own, so stop_servers can end it and whatever it started. It does
# not inherit the lock (9) or the caller's output, or it would hold both after this script has gone.
background() {
  local name="$1"
  shift
  (cd "$ROOT" && exec setsid nohup "$@" >"$STATE/$name.log" 2>&1 9>&- </dev/null) &
  echo $! >"$STATE/$name.pid"
}

start_servers() {
  warm_function_cache
  background functions supabase functions serve --env-file supabase/functions/local.env
  for _ in $(seq 120); do grep -q 'Serving functions' "$STATE/functions.log" 2>/dev/null && break; sleep 1; done
  grep -q 'Serving functions' "$STATE/functions.log" || { say 'the Edge Functions did not start:'; tail -20 "$STATE/functions.log" >&2; return 1; }
  (cd "$ROOT" && npm run --silent seed:local >"$STATE/seed.log" 2>&1) || { say 'seeding the local accounts failed:'; tail -20 "$STATE/seed.log" >&2; return 1; }
  background worker node scripts/worker-local.mjs
  for _ in $(seq 60); do grep -q 'local worker: watching' "$STATE/worker.log" 2>/dev/null && break; sleep 1; done
  grep -q 'local worker: watching' "$STATE/worker.log" || { say 'the local worker did not start:'; tail -20 "$STATE/worker.log" >&2; return 1; }
}

# Auth reads its settings when its container starts, from the checkout the stack was started in. A checkout that
# turns on Auth's OAuth server (the MCP function signs people in through it) therefore needs the stack started
# again from its own config, once; a checkout that leaves it off works with either. Called with the lock held.
ensure_auth_settings() {
  awk '/"oauth_server"/{found=1} found && /"enabled"/{print; exit}' "$ROOT/supabase/config.jsonc" | grep -q true || return 0
  docker inspect supabase_auth_scribe --format '{{json .Config.Env}}' 2>/dev/null | grep -q 'GOTRUE_OAUTH_SERVER_ENABLED=true' && return 0
  say "starting the stack again from $ROOT: its config turns on Auth's OAuth server"
  (cd "$ROOT" && supabase stop --no-backup >"$STATE/restart.log" 2>&1 && supabase start -x "$EXCLUDE" >>"$STATE/restart.log" 2>&1) || { tail -20 "$STATE/restart.log" >&2; exit 1; }
}

with_stack() {
  local mode="$1"
  shift
  [ "${1:-}" = '--' ] && shift
  [ $# -gt 0 ] || { say "nothing to run. Usage: scripts/cloud-stack.sh $mode -- <command>"; exit 2; }
  exec 9>"$LOCK"
  flock -n 9 || { say 'another checkout has the stack; waiting for it'; flock 9; }
  setup
  stop_servers
  ensure_auth_settings
  say "database reset to the migrations of $ROOT"
  (cd "$ROOT" && supabase db reset >"$STATE/reset.log" 2>&1) || { say 'the migrations did not apply:'; tail -30 "$STATE/reset.log" >&2; exit 1; }
  if [ "$mode" = run ]; then start_servers || { stop_servers; exit 1; }; fi
  local code=0
  (cd "$ROOT" && timeout "${CLOUD_STACK_TIMEOUT:-1200}" "$@" 9>&-) || code=$?
  if [ "$mode" = run ]; then
    # Kept for the caller to read after a failure: what the functions and the worker said.
    cp "$STATE/functions.log" "$ROOT/.cloud-stack-functions.log" 2>/dev/null || true
    cp "$STATE/worker.log" "$ROOT/.cloud-stack-worker.log" 2>/dev/null || true
    stop_servers
  fi
  exit "$code"
}

case "${1:-}" in
  setup) setup ;;
  db | run) with_stack "$@" ;;
  *) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2 ;;
esac
