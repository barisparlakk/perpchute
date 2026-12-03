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
- **Done:** S6 GO (D-004, D-005): live mainnet trader risk via Hawkeye `viewMargin` simulated over Helius in a route handler (`web/lib/hawkeye.ts`, `GET /api/phoenix/trader/[authority]`), verified in `/spike` and `pnpm --dir web spike:rise`. M1: design tokens (`app/globals.css`), parachute mark, header/footer, `DataBadge` / `TierPill` / `Card`, landing `/` with hero, "at risk right now" (Risk API `/markets/at-risk`, labelled fixture fallback), how-it-works, replay headline. Builds, typechecks, no horizontal scroll at 375 px.
- **In progress:** none, all committed.
- **Next:** M2: `/shadow` (address input) + `/shadow/[authority]` using the Hawkeye route (tier, score, collateral/MM) plus per-position rows via `viewMarginForAsset` / `viewLiquidationPrice`; then `/dashboard` with the risk gauge and `/plan` from the Risk API.
- **Blocked:** nothing. With the VPN on, Phoenix REST answers (D-006), but this Mac's system DNS still fails for perp-api (`getaddrinfo ENOTFOUND` / `curl: (6) Could not resolve host`; `dig` resolves). So the Next server can't reach REST locally until DNS is fixed. On-chain reads over Helius work (D-005).
- **Needs from others:** C: `/markets/at-risk` returns `[]` in live mode. Until the watchlist lands the landing shows the fixture with a "Demo data" badge. A/B: a cloned, already-activated trader for the fork demo (D-004). Everyone: Helius free tier 429s on bursts, and mainnet `getTransaction` needs `maxSupportedTransactionVersion: 1` (D-005).
- **Preview URL:** —

## Humans
- [ ] Barış: log in + register on hackathons.solana.com (submissions hidden until close)
- [ ] Barış: claim Helius free RPC perk → put URL in both `.env` files (never commit)
- [ ] Selim: confirm Anchor + Solana CLI + Surfpool installed
- [ ] Both: SPEC freeze 18:00 Thu
- [ ] Both: merge to main ≈10:00 / 22:00 daily
