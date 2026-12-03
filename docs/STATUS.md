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
- **In progress:** none, all committed.
- **Next:** M4 rescue timeline over SSE (`RESCUER_EVENTS_URL`, fixture events until B is up).
- **Blocked:** nothing.
- **Needs from others:** A: Guard IDL + program ID in `packages/shared/idl/` (swap the mock in `web/lib/guard.ts`; account order/args are my best reading of SPEC §5). **A/humans: `USDC_MINT` in `packages/shared` is not a valid mint** (`EPjFWdw5…ZQsXS`); real USDC is `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (from Rise). Web uses the correct one locally; please fix shared via DECISIONS. A/B: fork with a cloned, already-activated trader (D-004) + `RPC_URL_FORK`. C: `/plan` for real accounts (now 501 → "Estimate (planner offline)"); live `/risk` for P(liq); watchlist for `/markets/at-risk`. Phoenix symbols are bare (`SOL`), not `SOL-PERP` as in the fixtures.
- **Preview URL:** —

## Humans
- [ ] Barış: log in + register on hackathons.solana.com (submissions hidden until close)
- [ ] Barış: claim Helius free RPC perk → put URL in both `.env` files (never commit)
- [ ] Selim: confirm Anchor + Solana CLI + Surfpool installed
- [ ] Both: SPEC freeze 18:00 Thu
- [ ] Both: merge to main ≈10:00 / 22:00 daily
