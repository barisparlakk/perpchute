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
  - M1: every §7.3 route works on fixtures (df3030d).
  - S5: **GO** on real liquidations (D-005). The `/v1/trades/{sym}/fills` feed carries `LiquidateViaMarketOrder` rows, and Helius program logs give the liquidated trader PDA, which `/v1/view/trader` turns into an authority. Checked end-to-end on mainnet; see `risk/DATA.md`.
  - M2 (partly): the engine's [VERIFY] fields are confirmed on a real TraderView (atoms, long sign, mark = value/size, bare symbols). A wallet with no Phoenix account now returns 404. `/markets/at-risk` scans a watchlist of real traders. Liquidation pipeline: `ripcord_risk/data/liquidations.py`, with `scan`, `resolve` and `summary` commands. 27 tests pass.
- **In progress:** a 30-day scan of fills on SOL, BTC and ETH (window 2026-11-03 → 12-03). Then `resolve` through Helius, then D-006 with the counts, then `at_risk build`.
- **Next:** M2 finish: live `/risk` and `/markets/at-risk` smoke-tested on real accounts. Then M3 planner, then M4 replay lab on the real events (liquidation price stand-in = fill price; account state reconstructed, labelled).
- **Blocked:** none. The dev network drops Phoenix for minutes at a time (resets and DNS failures); the scans retry and resume from a checkpoint.
- **Needs from others:** D/B: `/risk/{authority}` returns 404 when a wallet has no Phoenix account. Position symbols are bare (`SOL`, not `SOL-PERP`).
- **API URL:** — (local: `cd risk && uv run uvicorn ripcord_risk.api:app --port 8000`)

## D — Web (web/) · owner Barış
- **Done:** S6 GO (D-004/006/007). M1 landing + design system. **M2 (f4a49cc):** `/shadow` (address form + traders recently active on Phoenix, read from chain), `/shadow/[authority]` and `/dashboard` (connected wallet) with risk gauge (tier, score vs preset trigger/target), collateral/MM, P(liq 1h) when the Risk API is live, positions with distance to liquidation, and "what Ripcord would do now" per preset. Data: `GET /api/trader/[authority]` = Phoenix REST via Rise (positions + margin, marks from `getLatestMarketsStats`) → Risk API `/risk` for P(liq) → Risk API `/plan`, else a labelled local estimate (`web/lib/plan.ts`). Fallback when REST is down: Hawkeye margin over Helius (no positions). Verified in the browser on real mainnet traders (cross and isolated subaccounts) and on the fixture account (demo badges).
- **In progress:** none, all committed.
- **Next:** M3 `/protect`: list the wallet's trader subaccounts → preset cards + advanced sliders → one tx (`create_protection` + `fund_escrow` + Phoenix `DelegateTrader`) against the Guard IDL mock; Fork / Mainnet-shadow switch; revoke flow.
- **Blocked:** nothing. Local DNS for perp-api works again with the VPN on (D-007 notes the earlier `ENOTFOUND`).
- **Needs from others:** C: `/plan` for real accounts (now 501 → web shows "Estimate (planner offline)"); live `/risk` for P(liq); watchlist for `/markets/at-risk`. Phoenix symbols are bare (`SOL`, `BTC`), not `SOL-PERP` as in the fixtures. A: Guard IDL in `packages/shared/idl/` for M3. A/B: cloned, already-activated trader for the fork (D-004).
- **Preview URL:** —

## Humans
- [ ] Barış: log in + register on hackathons.solana.com (submissions hidden until close)
- [ ] Barış: claim Helius free RPC perk → put URL in both `.env` files (never commit)
- [ ] Selim: confirm Anchor + Solana CLI + Surfpool installed
- [ ] Both: SPEC freeze 18:00 Thu
- [ ] Both: merge to main ≈10:00 / 22:00 daily
