# STATUS — each agent updates only its own section, every session

_Last human sync: —_

## A — Guard (programs/) · owner Selim
- **Done:** —
- **Next:** S1 (PDA as Phoenix position_authority via CPI), S2 (on-chain health read)
- **Blocked:** —
- **Needs from others:** —
- **Program ID (fork):** —

## B — Rescuer + fork (rescuer/, scripts/) · owner Selim
- **Done:** S4 **GO** (D-003): simulate [reduce-only order + Hawkeye view_margin] on real mainnet traders gives before/after tier and score, with no keys. S3 **GO** (D-004): native Windows Surfpool mainnet fork. A fresh fork trader registers, deposits and opens a ~10x SOL long. Mark crash: at_risk −7%, cancellable −8%, liquidatable −9%. A reduce-only rescue order fills at `liquidatable`, but into a stale cloned book: `crash.ts` must also move the book before M4 PnL numbers are honest.
- **Done (M1+M2):** `pnpm --filter @ripcord/rescuer shadow` / `fork`. Pieces: zod config, REST (shadow) and Hawkeye (fork) health sources, watchlist/discovery/top-N registry, Risk API planner with a local 5%-grid fallback, `events.jsonl` + SSE server on :8787. Routes: `GET /events` (SSE; `?format=json`), `/stats`, `/health`, **`/shadow/{authority}?sub=`** (health + plan + simulated before/after; hypothetical max-step reduce if below trigger). Shadow guard: fetch-level block on send methods (covers the Rise SDK) + no-signer assertion. 16 tests green. Live: 10 real mainnet traders simulated per pass (52–157k CU). `92dpVU…` sub 1 is **AtRisk live** (665); a simulated 25% reduce takes it to Safe (496).
- **Done (M3, D-008):** `fork:up` (Surfpool + mark keeper) → `fork:seed` (two identical twins) → `fork` → `fork:crash` (mark **and** book move) → `fork:reduce`. Fresh fork: twins Safe 194 → Cancellable 806 at −8%; a real 25% reduce-only fills (score 806 → 675, EC $22.11 → $19.78; no more stale-book gain).
  - [x] Fork sell gap fixed: refill now resets the spline fill cursors, so a reduce fills at −0.05% vs mark. Mids are anchored to the mark (D-008 amendment 2).
  - [ ] **Open (fork fidelity):** a trade makes Phoenix recompute the mark from its oracle, reverting our crash (5905 → 6416), so post-rescue health is wrong. Override the oracle/price inputs in `movePrice` (D-008 amendment 2). Until then, quote rescue cost from mainnet shadow simulations (lead).
- **Handoff (laptop sleep, 3 Dec ~11:20Z):** In flight: the oracle-revert item above (timeboxed, lead says M4 next). M4 not started; the plan is an executor against a mock Guard IDL from SPEC §5.2/5.3, marked `// INTEGRATION: real Guard IDL`. Lead notes from A's spike: patch trader capability before DelegateTrader, Guard PDA writable, ≥500k CU. No background processes: fork stopped. Restart (repo root): `pnpm --filter @ripcord/rescuer fork:up` (background) → `fork:seed -- --usdc 100 --lots 1500` → `fork` → `fork:crash -- --market SOL --drop 8 --steps 4` → `fork:reduce -- --lots 375`. Uncommitted: only `pnpm-lock.yaml` (humans) and scratch checks in `rescuer/data/` (gitignored). D-numbers: B has D-013..D-016 next.
  - [x] **M3 sub-item:** `crash.ts` moves the book (spline mids × ratio + refill).
- **Next:** M4 executor (rescue via Guard CPI on the fork). Needs A's Guard IDL/.so. Until then: re-check after each step and pause the keeper around sends (D-008 race).
- **Blocked:** —
- **Needs from others:** Helius RPC URL (Barış); the public RPC works for now. Fix `PHOENIX_PROGRAM_ID` in shared constants (`EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih`; A/humans, with USDC_MINT D-007). Guard IDL (A) for M4. **Contract question (humans):** Phoenix symbols are `SOL`, `BTC`, `PEARL`…; the shared fixtures say `SOL-PERP`. Rescuer emits Phoenix symbols as-is. D/C: please confirm or we add a DECISIONS entry. Mainnet note for C/pitch: top accounts cluster at score ~470–490, since max-leverage opens sit at IM = 2×MM, so the balanced trigger 800 rarely fires on mainnet today. Shadow has `--trigger` for demos (logged as a DEMO override).
- **Fork:** `pnpm --filter @ripcord/rescuer fork:up` (`scripts/fork.sh`) → `http://127.0.0.1:8899` + mark keeper. Restart between demo runs. If stopped without Ctrl-C, kill the leftover `surfpool.exe` and keeper `node.exe` (D-008). Also: A's WSL Surfpool would collide on :8899, so use another port (`--port`) or share one instance.

## C — Risk + replay lab (risk/) · owner Barış
- **Done (branch `agent/c-risk`, merged with main at 8e56a67):**
  - M1: every §7.3 route works.
  - S5 **GO** (D-005). The probe passes all 10 routes.
  - Liquidatee resolution + no liquidation fee (D-008). D-009: score triggers sit a fixed, small price distance from liquidation (proposal, waiting for Barış).
  - M2: live `/risk` (404 when the wallet has no Phoenix account); `sizeLots` in real lots; `/markets/at-risk` on a watchlist with a background refresh.
  - M3: `/plan` with a live planner.
  - 30-day data (2026-11-03 → 12-03):
    - SOL: 243k fills → 1,030 liquidation events, $5.84M
    - BTC: 504k fills → 1,660 events, $6.39M
    - ETH: 78k fills → 158 events, $0.28M
    - 2,846/2,848 events resolved to a wallet; side check 2,845/2,846; only 4 traders were liquidated in two markets within 15 min.
  - M4 engine (`ripcord_risk/replay.py`, hand-tested) has run on all 2,771 episodes. 40 tests pass.
- **Replay results (h4h; slippage 10 bps assumed, no historical book):**

  | Preset | Prevented | Too late (<1 bar) | $ saved total | $ saved, top/bottom 1% trimmed | Median per episode |
  |---|---|---|---|---|---|
  | Conservative 700 | 68.5% | 450 | $9.5k | $1.0k | −$0.21 |
  | Balanced 800 | 48.8% | 928 | $6.8k | −$3.3k | −$0.26 |
  | Aggressive 900 | 16.2% | 1,886 | −$2.1k | −$0.8k | −$0.35 |

  The median prevented position keeps only 30–53% of its size.
  **Honest reading:** "$ saved" is noise around zero, dominated by a few whales (one $1.23M SOL position swings it by ±$2–8k). Pitch with prevented % and position kept, not $.
- **In progress:** none. Everything is committed.
  - Replay outputs are in `risk/data/replay/*.json`, the checks in `risk/data/liq/checks.json`, the watchlist (just built) in `risk/data/watchlist.json`. All gitignored; rebuild with the commands in `risk/DATA.md`.
  - The snapshot logger is **not** running.
- **Next:**
  1. Wire `/replay/summary` and `/replay/events` to `data/replay/<preset>.json` (today they still serve fixtures). Commit a small results copy for the HF deploy.
  2. Start the snapshot logger (`nohup uv run python -u -m ripcord_risk.snapshot_logger --every-min 5 > data/snapshots.log &`) for real false positives.
  3. Smoke-test `/markets/at-risk` on the watchlist.
  4. Write a D-017+ entry with the replay results (next number: check origin first).
- **Blocked:** none.
- **Needs from others:**
  - Barış: decide on D-009 (presets) and the pitch metric (prevented % vs $).
  - B/D: `/risk` returns 404 for a wallet with no Phoenix account; `sizeLots` is in lots; symbols are bare (fixture switch waiting for Barış's OK).
- **API URL:** — (local: `cd risk && uv run uvicorn ripcord_risk.api:app --port 8000`)

## D — Web (web/) · owner Barış
- **Done:** S6 GO (D-004/006/007). M1 landing + design system. **M2 (f4a49cc):** `/shadow` (address form + traders recently active on Phoenix, read from chain), `/shadow/[authority]` and `/dashboard` (connected wallet) with risk gauge (tier, score vs preset trigger/target), collateral/MM, P(liq 1h) when the Risk API is live, positions with distance to liquidation, and "what Ripcord would do now" per preset. Data: `GET /api/trader/[authority]` = Phoenix REST via Rise (positions + margin, marks from `getLatestMarketsStats`) → Risk API `/risk` for P(liq) → Risk API `/plan`, else a labelled local estimate (`web/lib/plan.ts`). Fallback when REST is down: Hawkeye margin over Helius (no positions). Verified in the browser on real mainnet traders (cross and isolated subaccounts) and on the fixture account (demo badges).
- **Done (M3, d4c11f4):** `/protect`: lists the wallet's Phoenix subaccounts with delegation state (self / Ripcord / other, read from the trader account's position authority), preset cards + Advanced sliders within `POLICY_BOUNDS`, escrow input, "Guard can / can never" box, and a review panel that shows every instruction and account before signing. One tx = `create_protection` + `fund_escrow` + Phoenix `DelegateTrader(→ Protection PDA)`; revoke = `DelegateTrader(→ owner)` + `close_protection`. Header Fork/Mainnet switch (fork shown only with `NEXT_PUBLIC_FORK_ENABLED=1`). Mainnet is preview-only: the server never returns a tx for mainnet and the client refuses too. On fork, the server compiles + simulates the tx; the wallet only signs and the web sends to the fork. Also `/protect?owner=<addr>` = read-only preview. Guard client is a mock from SPEC §5 (`web/lib/guard.ts`, `// INTEGRATION:`), placeholder program ID, so signing stays disabled until A publishes the IDL. Verified: mainnet preview on a real trader, policy validation, fork error "local fork RPC is not running" shown when no validator.
- **Done (M4, c49b7ea):** rescue timeline on `/dashboard` (also shown before a wallet connects). `GET /api/rescues/stream` proxies the rescuer SSE `RESCUER_EVENTS_URL/events` (sends a `source` frame first, then passes B's frames through; accepts default `data:` frames or `event: rescue`). If the rescuer isn't reachable it replays `packages/shared/fixtures/rescue-events.json` on a loop with a "Demo data" badge and a "numbers are not real" line, and never mixes demo and live events. Newest rescue = hero card with animated score before → after, tier change, score bar to 1000, bounty / rescuer / slot / tx; older rescues listed below. Verified in the browser against a local mock rescuer on :8787 (live) and with it stopped (fixture fallback). **Fix (6fe65e9):** the local plan estimate now says why it is shown: planner offline (connection failed / no URL), too slow, can't reach Phoenix (503), or error N. With C's API answering in time the dashboard shows C's live plan + P(liq).
- **In progress:** nothing uncommitted. Paused for the usage limit before starting the issue #1 tasks.
- **Next:** (1) mark `USDC_MINT` in `web/lib/guard.ts` with `// INTEGRATION: switch to packages/shared USDC_MINT once A's fix lands`; (2) Phoenix invite gate: server route calling `/v1/invite/check/{wallet}` (look up the Rise call first), and on `/dashboard` + `/protect` show a clear "no Phoenix account / invite yet" state for non-whitelisted wallets; (3) then M5. Next DECISIONS entry is D-017 or later (A/B hold D-003..D-016 locally; C has D-009 on its branch).
- **Blocked:** nothing.
- **Needs from others:** **C:** `/plan` took 18 s and `/risk` sometimes 503s with Phoenix `HTTP 429` (orderbook fetches, e.g. `/v1/view/orderbook/ETH`) on DEarTs… even when the score is far below the trigger; the web waits 8 s, then shows "planner too slow". Skipping orderbooks when no rescue is needed would fix most of it. **B:** SSE frames as `data: <RescueEvent JSON>` (or `event: rescue`) on `GET /events`; tell me if you use another event name. **A:** Guard IDL + program ID in `packages/shared/idl/`; fix shared `USDC_MINT` (`EPjFWdw5…ZQsXS` is not a valid mint; real one is `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`). **A/B:** fork with a cloned, already-activated trader + `RPC_URL_FORK`. **Barış (human):** the mainnet demo wallet needs a real Phoenix invite.
- **Preview URL:** —

## Humans
- [ ] Barış: log in + register on hackathons.solana.com (submissions hidden until close)
- [ ] Barış: claim Helius free RPC perk → put URL in both `.env` files (never commit)
- [ ] Selim: confirm Anchor + Solana CLI + Surfpool installed
- [ ] Both: SPEC freeze 18:00 Thu
- [ ] Both: merge to main ≈10:00 / 22:00 daily
