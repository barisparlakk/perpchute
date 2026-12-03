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
- **Done (df3030d):** M1. The FastAPI app serves every §7.3 route (`risk/ripcord_risk/api.py`). `RIPCORD_RISK_MODE=fixtures` serves fixtures. Live mode serves the fixture authority from fixtures and real accounts from Phoenix, or returns a 503, never fake numbers. Every response has an `X-Ripcord-Source` header. The pydantic mirror (`schemas.py`) round-trips all shared fixtures. The baseline first-passage model (`models/baseline.py`) and the engine (`engine.py`) are tested offline. The pure-Python trader PDA derivation matches the Rise SDK fixture vectors. Dockerfile for HF Spaces. 22 tests pass (`cd risk && uv run pytest`). S5 routes are mapped from the SDK source in `risk/DATA.md` and D-003.
- **In progress:** none. Everything is committed. S5 is still PENDING: no route has run successfully yet.
- **Next:** run `cd risk && uv run python -m ripcord_risk.probe --authority <wallet> --scan-days 30` from a normal terminal, record GO/NO-GO in DECISIONS, then M2: confirm the [VERIFY] fields in `engine.py` (TokenAmount `ui`, position sign, mark = positionValue/size, candle symbol form and time units) and add the watchlist for `/markets/at-risk`.
- **Blocked:** the agent sandbox cannot reach `perp-api.phoenix.trade` or public RPC (TLS reset; WebFetch and the browser pane fail too). Running unsandboxed was refused.
- **Needs from others:** Barış: run the probe above, or allow the Phoenix host for agent C. Known Phoenix trader wallets for the watchlist.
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
