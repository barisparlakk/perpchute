# @ripcord/rescuer

The Ripcord keeper (SPEC §6). It watches traders, plans a rescue, and then does one of three things depending on the mode:
- **fork:** sends a Guard `rescue` transaction;
- **shadow:** simulates the rescue on mainnet;
- **replay:** replays historical liquidations.

Every rescue is emitted as a `RescueEvent` (`packages/shared/src/types.ts`) on an SSE stream.

| Mode | Chain | Sends a tx? | Keys | What it is for |
|---|---|---|---|---|
| `shadow` | mainnet (read + `simulateTransaction`) | **never** (send guard + no-signer assert) | none | "What Ripcord would do right now" for real Phoenix accounts |
| `fork` | local Surfpool mainnet fork only (`localRpc` refuses other hosts) | yes, Guard `rescue` | fork test keys in `.keys/` (never funded anywhere real) | The real rescue demo |
| `replay` | none | never | none | Agent C's replayed liquidations → Guard gates → competing simulated bots → events + leaderboard |

## Run

Node ≥ 20. Run the commands from the repo root. `pnpm` forwards everything after `--` to the script.

```bash
# shadow: live mainnet, read-only. Top-N riskiest traders (or --watchlist file.json), one pass or a loop
pnpm --filter @ripcord/rescuer shadow -- --once --top 20
pnpm --filter @ripcord/rescuer shadow -- --top 20 --trigger 300   # demo override: plan above score 300 instead of the preset trigger

# fork: needs the local fork (below) and a protected trader
pnpm --filter @ripcord/rescuer fork:up                             # Surfpool on 127.0.0.1:8899 + mark keeper (+ Guard if GUARD_SO is set)
pnpm --filter @ripcord/rescuer fork -- --preset conservative --watchlist data/fork-watchlist.json

# replay: C's results file is best; otherwise RISK_API_URL /replay/events (labelled "fixture" while the API serves fixtures)
pnpm --filter @ripcord/rescuer replay -- --replay-file ../risk/data/replay/balanced.json --preset balanced --speed 600
pnpm --filter @ripcord/rescuer replay -- --once                    # no waits, exits after the report

# demo (one command, split screen): fork → seed twins → Guard protect → rescuer → crash → rescue
GUARD_SO=/path/to/ripcord_guard.so pnpm demo -- --fresh            # new fork with this Guard build
GUARD_SO=/path/to/ripcord_guard.so pnpm demo                       # reuse the running fork, new twins
pnpm demo -- --side short                                          # short twins, price rallies instead
pnpm demo -- --order-lots 0                                        # no resting same-side order (reduce-only only)
pnpm demo -- --preset balanced --keep-crash --stop-fork

pnpm --filter @ripcord/rescuer test                                # unit tests (no network)
pnpm --filter @ripcord/rescuer typecheck
```

If `pnpm` is not on PATH, run the same scripts directly:
- `node rescuer/node_modules/tsx/dist/cli.mjs scripts/demo.mts …`
- `node rescuer/node_modules/tsx/dist/cli.mjs rescuer/src/cli.ts --mode shadow …`

**Step-by-step fork tools**, all in `scripts/`:

| Command | What it does |
|---|---|
| `fork:seed` | twins, `--side`, `--order-lots` |
| `fork:guard` | `GUARD_SO` → upgradeable deploy |
| `fork:protect` | Guard protection for the protected twin |
| `fork:crash` | moves the price |
| `fork:rescue` | one end-to-end rescue with evidence |
| `fork:reduce` | a manual reduce-only order |
| `fork:keeper` | the mark keeper |

## Endpoints (default port 8787)

| Route | Returns |
|---|---|
| `GET /events` | SSE: `id: <id>` + `data: <RescueEvent JSON>` per event (no event name). Replays the last 50 on connect, plus `: hb` heartbeats. `?format=json&limit=N` returns a JSON array instead. |
| `GET /stats` | `RescuerStats[]`: fork rescuers in fork mode, the simulated bots in replay mode. Never mixed. |
| `GET /health` | `{ ok, mode, startedAt, lastTickAt, watched }`. Replay mode adds `replay` (source, input, report). |
| `GET /shadow/{authority}?sub=&pda=` | Shadow mode only: health, plan and the simulated before/after. |

`RescueEvent` per mode (D-212):

| Mode | `protection` / `slot` / `signature` | `rescuer` | Other |
|---|---|---|---|
| fork | all set | rescuer wallet | — |
| shadow | null | null | bounty `"0"` |
| replay | null | `replay:<bot>` | `ts` is the historical time |

A `CancelRiskIncreasing` event has `sizeLots: "0"` (the position is untouched).

`fixtures/recorded-rescues.jsonl`: four real fork rescues (cancel + reduce for a short twin and a long twin, Guard D-112), one `RescueEvent` per line; copy it to `web/data/recorded-rescues.jsonl` for the public timeline.

## Rescue logic

1. **Plan** (Risk API `POST /plan`, else the local planner):
   - **Cancel first** when the trader has same-side resting orders: a long's bids, a short's asks (D-211 / D-213).
   - **Then reduce-only:** the smallest 5%-grid close that reaches the policy target, capped at `max_step_bps` of the current position.
2. **Executor (fork):**
   - Takes the on-chain policy, cooldown and rolling window from the Protection account (on-chain beats the preset). A step that doesn't fit the window is cut to fit.
   - Fork health (Hawkeye) can't see resting orders, so it **probes a cancel first**. The Guard decides: `NothingToCancel` (6022) means none, and the reduce-only goes in the same call.
   - A cancel that doesn't land never blocks the reduce.
3. **Compute units:** every `rescue` tx, of either kind, is sent with **`SetComputeUnitLimit(1_400_000)`**.
   - Hawkeye margin views cost ~80k CU each when the trader has resting orders.
   - Measured: a ReduceOnly with one resting order used 572k, a cancel 358–497k. The old ~400k guidance fails these (A's D-111).
   - On the fork the fee is 0. On mainnet, priority fees would scale with the limit.

## Environment (names only, never commit values; `.env` is gitignored)

| Name | Used by | Default / note |
|---|---|---|
| `MODE` | cli | `shadow` (or `--mode`) |
| `RPC_URL`, `RPC_URL_MAINNET` | shadow | public mainnet RPC. A free Helius URL works; it is redacted in logs. |
| `RPC_URL_FORK` | fork, scripts | `http://127.0.0.1:8899` (must be local) |
| `RISK_API_URL` | planner, replay | unset → local planner fallback |
| `PHOENIX_API_URL` | shadow, replay lot decimals | `https://perp-api.phoenix.trade` |
| `RESCUER_PORT` / `RESCUER_POLL_MS` | events server / watch loop | 8787 / 5000 |
| `RESCUER_PRESET` | cli | `balanced` (or `--preset`) |
| `RESCUER_WATCHLIST` | cli | JSON `TraderRef[]` (or `--watchlist`) |
| `RESCUER_FORK_SYMBOLS` | fork health | `SOL` |
| `RESCUER_EVENTS_PATH` | fork/shadow event log | `data/events.jsonl`. Replay always writes `data/replay-events.jsonl`. |
| `RESCUER_SHADOW_TOP_N` / `RESCUER_SHADOW_TRIGGER` | shadow | 10 / unset (`--top`, `--trigger`) |
| `LOG_LEVEL` | all | `info` |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `RESCUER_TELEGRAM_SUBS` | notifier | unset → notifier off. The token is never logged. |
| `GUARD_SO` | demo, `fork:up`, `fork:guard` | path to Agent A's `ripcord_guard.so` |
| `SURFPOOL_BIN`, `FORK_PORT`, `FORK_WS_PORT`, `FORK_DATASOURCE`, `KEEPER_INTERVAL`, `KEEPER_SYMBOLS` | `scripts/fork.sh` | see the header of `fork.sh` |
| `FORK_SEND_LOGS` | fork scripts | debug: print simulation logs of a failed tx |

## Safety

- **Shadow never sends.**
  - At startup, `assertNoSigner()` refuses any signer env.
  - `installSendGuard()` blocks `sendTransaction`-class RPC methods. Tests enforce both.
  - Replay mode uses the same guards.
- **Fork mode signs only with fork test keys** (`.keys/fork-*.json`, gitignored, created on first use, never funded on a real cluster). `localRpc()` refuses any non-local RPC.
- **Never print or commit a secret.** RPC URLs are redacted in logs.

## Layout

| Path | Contents |
|---|---|
| `src/cli.ts` | entry, modes |
| `src/config.ts` | zod env |
| `src/watcher/` | tick loop |
| `src/registry/` | watchlist, top-N, Guard registry |
| `src/phoenix/` | health sources (REST, Hawkeye), symbols |
| `src/planner/` | Risk API + local fallback |
| `src/executor/` | Guard client (IDL from `packages/shared/idl`), fork executor |
| `src/shadow/` | simulate + send guard |
| `src/replay/` | M7 |
| `src/events/` | store + SSE server |
| `src/notifier/` | Telegram |
| `src/fork/` | cheats, test traders, `readyForkClient` |

Decisions: `docs/DECISIONS.md` D-201 … D-214.
