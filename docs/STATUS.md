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
- **Done:** Next.js 15 + Tailwind v4 app in `web/` (builds, typechecks). Wallet adapter: Solflare explicit, Phantom/Backpack via Wallet Standard. `/api/rpc` proxy (key server-side, mainnet read-only allowlist, `sendTransaction` only on fork). `/api/phoenix/trader/[authority]` route via Rise. `/spike` page. Rise bundles in the browser with no polyfills but adds ~156 kB gzip → decision: Rise server-side in route handlers (D-004).
- **In progress:** S6 live read NOT verified: this network SNI-resets perp-api.phoenix.trade and public Solana RPCs (see D-004). Files: `web/app/{layout,providers,page}.tsx`, `web/app/spike/*`, `web/app/api/*`, `web/lib/{env,phoenix}.ts`, `web/scripts/spike-rise.ts`, `web/.env.example`, root `pnpm-lock.yaml` (B touches it too).
- **Next:** with Helius key or VPN: `pnpm --dir web spike:rise <authority>` and `/spike` "Read via route handler" → record live result in DECISIONS. Then M1 landing + design system.
- **Blocked:** Phoenix API + public RPCs unreachable from this Mac (SNI filtering). Helius host is reachable.
- **Needs from others:** Barış: Helius key as `RPC_URL_MAINNET` in root `.env`, or a VPN. A/B: activating a Phoenix trader needs Phoenix's `trader_onboarder` signature (referral/invite) → the fork demo likely needs a cloned, already-activated trader (D-004).
- **Preview URL:** —

## Humans
- [ ] Barış: log in + register on hackathons.solana.com (submissions hidden until close)
- [ ] Barış: claim Helius free RPC perk → put URL in both `.env` files (never commit)
- [ ] Selim: confirm Anchor + Solana CLI + Surfpool installed
- [ ] Both: SPEC freeze 18:00 Thu
- [ ] Both: merge to main ≈10:00 / 22:00 daily
