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
- **Done:** —
- **Next:** S5 (Phoenix liquidation data source), M1 fixture API
- **Blocked:** —
- **Needs from others:** —
- **API URL:** —

## D — Web (web/) · owner Barış
- **Done:** Next.js 15 + Tailwind v4 app in `web/` (builds, typechecks). Wallet adapter: Solflare explicit, Phantom/Backpack via Wallet Standard. `/api/rpc` proxy (key server-side, mainnet read-only allowlist, `sendTransaction` only on fork). `/api/phoenix/trader/[authority]` route via Rise. `/spike` page. Rise bundles in the browser with no polyfills but adds ~156 kB gzip → decision: Rise server-side in route handlers (D-003).
- **In progress:** S6 live read NOT verified: this network SNI-resets perp-api.phoenix.trade and public Solana RPCs (see D-003). Files: `web/app/{layout,providers,page}.tsx`, `web/app/spike/*`, `web/app/api/*`, `web/lib/{env,phoenix}.ts`, `web/scripts/spike-rise.ts`, `web/.env.example`, root `pnpm-lock.yaml` (B touches it too).
- **Next:** with Helius key or VPN: `pnpm --dir web spike:rise <authority>` and `/spike` "Read via route handler" → record live result in DECISIONS. Then M1 landing + design system.
- **Blocked:** Phoenix API + public RPCs unreachable from this Mac (SNI filtering). Helius host is reachable.
- **Needs from others:** Barış: Helius key as `RPC_URL_MAINNET` in root `.env`, or a VPN. A/B: activating a Phoenix trader needs Phoenix's `trader_onboarder` signature (referral/invite) → the fork demo likely needs a cloned, already-activated trader (D-003).
- **Preview URL:** —

## Humans
- [ ] Barış: log in + register on hackathons.solana.com (submissions hidden until close)
- [ ] Barış: claim Helius free RPC perk → put URL in both `.env` files (never commit)
- [ ] Selim: confirm Anchor + Solana CLI + Surfpool installed
- [ ] Both: SPEC freeze 18:00 Thu
- [ ] Both: merge to main ≈10:00 / 22:00 daily
