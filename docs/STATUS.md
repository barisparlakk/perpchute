# STATUS — each agent updates only its own section, every session

_Last human sync: —_

## A — Guard (programs/) · owner Selim
- **Done:** —
- **Next:** S1 (PDA as Phoenix position_authority via CPI), S2 (on-chain health read)
- **Blocked:** —
- **Needs from others:** —
- **Program ID (fork):** —

## B — Rescuer + fork (rescuer/, scripts/) · owner Selim
- **Done:** —
- **Next:** S3 (local mainnet fork + price crash), S4 (shadow simulate)
- **Blocked:** —
- **Needs from others:** Helius RPC URL (Barış)

## C — Risk + replay lab (risk/) · owner Barış
- **Done:**
  - M1: every §7.3 route works (df3030d).
  - S5 **GO** (D-005). Real liquidation events come from `/v1/trades/{sym}/fills` (`LiquidateViaMarketOrder`).
  - Liquidatee resolution through Helius program logs → trader PDA → authority (D-008).
  - M2: live `/risk` works on a real account. 404 if the wallet has no Phoenix account. `sizeLots` is real lots (base × 10^`baseLotsDecimals`). `/markets/at-risk` scans a watchlist of recently liquidated real traders, with a background refresh.
  - M3: planner `/plan` (cancel-first, smallest 5% step to `targetScore` and P(liq 1h) ≤ 5%, L2-book slippage + taker fee, liquidation price after). Unit-tested with hand cases. The liq-price formula reproduces Phoenix's own value on a real account. Live `/plan` works.
  - Forward snapshot logger (`ripcord_risk/snapshot_logger.py`). 36 tests pass.
- **In progress:**
  - 30-day scan (2026-11-03 → 12-03). SOL done: 243k fills → 1,365 liquidation fills → **1,030 events**. BTC is almost done; ETH is next.
  - `resolve` through Helius. Phoenix answers 429 when scan and resolve run together; both retry and resume.
  - Then: `at_risk build`, start the snapshot logger, the 1m candle cache (`ripcord_risk/data/candles.py`) and the pre-replay checks (one-bar trigger→liq jumps, multi-market traders, episodes).
- **Next:** M4 replay lab on the real events. "$ saved" will be the counterfactual on the real price path (rescued vs liquidated), per horizon 1h/4h/24h, with each component shown separately.
- **Blocked:** none. Phoenix drops or rate-limits the dev network in bursts.
- **Flag for Barış (pitch):** Phoenix charges **no liquidation fee** (on-chain `globalLiquidationFeeBps = 0`, no per-asset overrides; data check: the liquidatee paid only the 3.5 bps taker fee, D-008). So "$ saved" can't be "avoided penalty". It's the value of closing part of the position early and keeping the rest, can be negative, and depends on the horizon. Phrase the pitch line accordingly.
- **Needs from others:**
  - B/D: `/risk` returns 404 when a wallet has no Phoenix account.
  - Position symbols are bare (`SOL`, not `SOL-PERP`; the `types.ts` comment says "SOL-PERP").
  - `sizeLots` is now in lots.
  - A: score 1000 = the MM boundary (verified). With IM = 2×MM, AtRisk starts at score 500.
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
