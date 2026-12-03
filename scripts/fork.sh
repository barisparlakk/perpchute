#!/usr/bin/env bash
# One command for the local Phoenix mainnet fork (SPEC §6, D-202/D-203):
#   1. Surfpool lazy mainnet fork on 127.0.0.1:$FORK_PORT
#   2. wait until it answers
#   3. mark keeper in the background (fresh marks + maker quotes)
#   4. load Agent A's Guard from $GUARD_SO at its fixed program ID (scripts/deploy-guard.mts)
# Ctrl-C stops everything. Restart between demo runs: fills eat cloned liquidity and state persists.
#
# Env: SURFPOOL_BIN (default: surfpool on PATH, else ~/tools/surfpool/surfpool(.exe)), FORK_PORT (8899),
#      FORK_WS_PORT (8900), FORK_DATASOURCE (mainnet | an RPC URL), KEEPER_INTERVAL (10), KEEPER_SYMBOLS (SOL),
#      GUARD_SO (path to ripcord_guard.so; optional)
set -euo pipefail
cd "$(dirname "$0")/.."

PORT="${FORK_PORT:-8899}"
WS_PORT="${FORK_WS_PORT:-8900}"
SOURCE="${FORK_DATASOURCE:-mainnet}"
BIN="${SURFPOOL_BIN:-}"
if [ -z "$BIN" ]; then
  if command -v surfpool >/dev/null 2>&1; then BIN=surfpool
  elif [ -x "$HOME/tools/surfpool/surfpool.exe" ]; then BIN="$HOME/tools/surfpool/surfpool.exe"
  elif [ -x "$HOME/tools/surfpool/surfpool" ]; then BIN="$HOME/tools/surfpool/surfpool"
  else echo "surfpool not found: set SURFPOOL_BIN" >&2; exit 1; fi
fi
TSX="rescuer/node_modules/.bin/tsx"
[ -x "$TSX" ] || { echo "run: corepack pnpm install --filter @ripcord/rescuer" >&2; exit 1; }

mkdir -p rescuer/data/fork
if curl -s -m 2 "http://127.0.0.1:$PORT" -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getSlot"}' | grep -q result; then
  echo "something already serves RPC on :$PORT; stop it first (or set FORK_PORT)" >&2; exit 1
fi

if [ "$SOURCE" = mainnet ] || [ "$SOURCE" = devnet ]; then SRC_ARGS=(--network "$SOURCE"); else SRC_ARGS=(--rpc-url "$SOURCE"); fi
echo "▶ surfpool ($BIN) fork of $([ "$SOURCE" = mainnet ] && echo mainnet || echo 'custom RPC') on :$PORT"
( cd rescuer/data/fork && exec "$BIN" start "${SRC_ARGS[@]}" --no-tui --no-studio --no-deploy -y \
    --port "$PORT" --ws-port "$WS_PORT" --tpu-quic-port 0 > surfpool.log 2>&1 ) &
SURF_PID=$!
KEEP_PID=""
# On Windows (Git Bash) killing the bash wrapper orphans surfpool.exe / node.exe: kill the Windows PID too.
stop_pid() {
  local pid="$1"; [ -n "$pid" ] || return 0
  if [ -r "/proc/$pid/winpid" ] && command -v taskkill >/dev/null 2>&1; then
    taskkill //F //T //PID "$(cat "/proc/$pid/winpid")" >/dev/null 2>&1 || true
  fi
  kill "$pid" 2>/dev/null || true
}
cleanup() { stop_pid "$KEEP_PID"; stop_pid "$SURF_PID"; }
trap cleanup EXIT INT TERM

for i in $(seq 1 60); do
  if curl -s -m 2 "http://127.0.0.1:$PORT" -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getSlot"}' | grep -q result; then break; fi
  kill -0 "$SURF_PID" 2>/dev/null || { echo "surfpool exited, see rescuer/data/fork/surfpool.log" >&2; exit 1; }
  sleep 1
done
echo "✓ fork up: http://127.0.0.1:$PORT (logs: rescuer/data/fork/surfpool.log)"

RPC_URL_FORK="http://127.0.0.1:$PORT" "$TSX" scripts/mark-keeper.mts --interval "${KEEPER_INTERVAL:-10}" --symbols "${KEEPER_SYMBOLS:-SOL}" \
  > rescuer/data/fork/keeper.log 2>&1 &
KEEP_PID=$!
for i in $(seq 1 150); do  # a cold fork loads every Phoenix market from mainnet first (D-208)
  grep -q refreshed rescuer/data/fork/keeper.log 2>/dev/null && break
  kill -0 "$KEEP_PID" 2>/dev/null || { echo "mark keeper died, see rescuer/data/fork/keeper.log" >&2; head -8 rescuer/data/fork/keeper.log >&2; exit 1; }
  sleep 1
done
grep -q refreshed rescuer/data/fork/keeper.log || { echo "mark keeper did not refresh within 150 s" >&2; exit 1; }
echo "✓ mark keeper running (logs: rescuer/data/fork/keeper.log)"

# Guard (Agent A): GUARD_SO = path to A's latest build (it changes with every rebuild, never copied into git).
if [ -n "${GUARD_SO:-}" ]; then
  RPC_URL_FORK="http://127.0.0.1:$PORT" GUARD_SO="$GUARD_SO" "$TSX" scripts/deploy-guard.mts || { echo "guard deploy failed" >&2; exit 1; }
else
  echo "(no GUARD_SO set: Guard not deployed; set it or run fork:guard later)"
fi

echo "next: pnpm --filter @ripcord/rescuer fork:seed  →  fork:protect  →  fork  →  fork:crash"
wait "$SURF_PID"
