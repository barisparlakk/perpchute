# STATUS — each agent updates only its own section, every session

_Last human sync: —_

## A — Guard (programs/) · owner Selim
- **Done:** S1/S2 **GO** (D-005, D-006, D-009). Early IDL (D-010). **M1:** all owner instructions; LiteSVM `tests/m1_owner.rs` 12 passed (every POLICY_BOUNDS edge on-chain, Rust bounds = `policy.ts`, owner-only, exit while paused); escrow ATA is `init_if_needed`. **M2:** `rescue` body (D-011): Hawkeye `HealthReader`, SDK-built `PlaceMarketOrderDelegated` (ReduceOnly, PDA-signed), trigger/step/window/slippage/improvement/bounty; `rules.rs` 5 unit tests. **Fix (D-107):** orderbook header offsets (asset_id @32, symbol @40), tested on real mainnet SOL orderbook bytes. **Shared, humans note:** IDL updated (errors 6018 `MarketMismatch`, 6019 `UnsupportedKind`), `RIPCORD_GUARD_PROGRAM_ID` set, `USDC_MINT` fixed (D-007). Branch rebased on origin/main bee5530.
- **Next:** see Handoff.
- **Blocked:** waiting for B's fork rerun of the first end-to-end rescue (.so sha256 2f37e4c3…, commit 605c273).
- **Needs from others:** B: rerun result; if it lands, `RescueExecuted.bounty` + pre/post `position_value` to close the quote-lot = USDC-atom [VERIFY].
- **Program ID (fork):** `B2MAoFHCwkEp2jDWYENfZzYZQ8pD15aqyr3GMNp33vx8` (keypair `.keys/ripcord_guard-keypair.json`, gitignored). Build/test (WSL Ubuntu-24.04, from `programs/`): `anchor build && cargo test -p ripcord-guard --lib --test m1_owner --test orderbook_header -- --test-threads=1`.
- **Handoff (2026-12-03 ~17:00 TR):** tree committed (HEAD 605c273+this STATUS commit), nothing running, not pushed.
  1. Wait for the lead's wake-up with B's rerun. If it fails, fix from the logs first (Guard logs the error name).
  2. Then renumber Agent A's D-entries only (main's D-005..D-009 are C/D's; do not touch them): D-005→D-101, D-006→D-102, D-007→D-103, D-009→D-104, D-010→D-105, D-011→D-106; D-107 stays. Places: Agent A blocks in DECISIONS.md (headers + refs at lines ~135–171), STATUS A, comments in `programs/ripcord-guard/src/*.rs`, `instructions/*.rs`, `Cargo.toml`, `packages/shared/src/constants.ts` (lines 3, 12). The IDL "D-005"/"D-009" text comes from Rust doc comments: rebuild and re-copy `target/idl/ripcord_guard.json`.
  3. Rebuild + run the tests above, commit, send HEAD sha to the lead (lead pushes and opens the PR).

## B — Rescuer + fork (rescuer/, scripts/) · owner Selim
- **Done:** —
- **Next:** S3 (local mainnet fork + price crash), S4 (shadow simulate)
- **Blocked:** —
- **Needs from others:** Helius RPC URL (Barış)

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
