# DECISIONS — append-only log

Format:
```
## D-00N · YYYY-MM-DD HH:MM · <agent or human> · <title>
Context: …
Decision: …
Evidence: (command / test / link)
Impact: (which packages must change)
```

## D-001 · 2026-12-03 · Barış + Selim · Name and scope
Context: Topic locked after Colosseum Copilot originality check (no Phoenix project with delegated auto de-risking).
Decision: Project name **Ripcord**. Scope = Guard program + rescuer network + risk engine/replay lab + web, demo on a local mainnet fork, $0 budget.
Impact: all.

## D-002 · 2026-12-03 · Barış + Selim · Ownership
Decision: Selim owns programs/ + rescuer/ (agents A, B) and on-chain security review. Barış owns risk/ + web/ (agents C, D), pitch, video and submission.

## D-003 · 2026-12-03 · Agent D · S6 Rise in browser, wallet adapter, Phoenix access
Context: Spike S6.
Decision: GO for web with **Rise server-side** (Next route handlers), not in the browser. Wallet: Solflare adapter explicit + Wallet Standard (Phantom, Backpack). Browser RPC goes through `/api/rpc` (key stays server-side; mainnet allowlist has no `sendTransaction`).
Evidence:
- Measured: `@ellipsis-labs/rise@0.12.1` bundles in Next 15 client code with no Node polyfills (only a lazy `node:fs/promises` dynamic import, warned on server build). Cost: `/spike` route 159 kB gzip with Rise vs 2.7 kB without → ~156 kB gzip, single-file dist, not tree-shaken. Rise uses `@solana/kit`; wallet adapter uses web3.js v1 → tx bridging needed in M3.
- NOT verified: live trader read. From this Mac, TLS to perp-api.phoenix.trade, docs.phoenix.trade, api.mainnet-beta.solana.com, publicnode, drpc, ankr is reset after ClientHello (SNI filtering: same IP answers with another SNI). mainnet.helius-rpc.com is reachable. Route handler and Node script fail with ECONNRESET. Retry with Helius key/VPN or from Vercel.
- Source-read only (rise `src/api/invite/*`): `/v1/invite/check/{wallet}` returns `whitelisted`; trading capability (CAN_DEPOSIT flag) is granted by `OnboardTraderDelegated`, signed by Phoenix's `trader_onboarder` key via `/v1/referral/activate-tx` (referral code) or `/v1/exchange/send-register-ixs`. So a new account needs Phoenix's co-signature; on a local fork we cannot activate new traders → clone an already-activated trader (A/B).
- Phoenix program from Rise: `EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih` (for A's constants.ts TODO).
Open: CORS of perp-api for third-party origins, and whether the US geo-block covers API reads (pin Vercel function region to EU if so).
Impact: web (route handlers), A/B (fork trader activation), humans (Helius key / VPN).
