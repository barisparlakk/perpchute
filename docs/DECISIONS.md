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

## D-003 · 2026-12-03 · Agent C · S5 Phoenix data sources: PENDING (routes mapped, not run)
Context: SPEC §9 S5 asks where Phoenix liquidation history lives and how far back it goes.
Decision: **Not GO yet.** The agent sandbox could not reach `perp-api.phoenix.trade` or public mainnet RPC (TLS reset; WebFetch and the browser pane failed too), so per rule 6 nothing below is verified. From the Rise SDK 0.12.1 source:
- Per-user liquidation history exists: `GET /v1/users/{authority}/liquidation-history` (kinds market_order / backstop / adl; slot, timestamp, signature, side, size, price). There is **no global REST list**.
- Global discovery candidate: `GET /v1/trades/{symbol}/fills` (time range + cursor) carries `instructionType` + `transactionSignature`; filter for the liquidation ix, then resolve the liquidatee via RPC `getTransaction` or the per-user route.
- Health: `GET /v1/view/trader/{traderPda}` gives `riskTier`, `maintenanceMargin`, `effectiveCollateral` and per-position `liquidationPrice`. Trader PDA seeds `["trader", authority, [pdaIndex], [subaccountIndex]]`, program `EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih`.
- Candles: `GET /v1/candles/{symbol}` (max 2500, trade + mark OHLC).
- WS channels `liquidations`, `riskEvents`, `activeTraderState` exist for forward collection.
Evidence: `risk/DATA.md`; verification command `cd risk && uv run python -m ripcord_risk.probe --authority <wallet> --scan-days 30` (to be run outside the sandbox; paste the summary here as D-00x).
Impact: C (replay data path); A can use the trader PDA seeds above for the S1 `[VERIFY]`. If the probe shows the fills feed has no liquidation `instructionType` or less than 30 days of history, the fallback is synthetic liquidations from real candles, labelled `dataSource: "synthetic"`.

## D-004 · 2026-12-03 · Agent D · S6 Rise in browser, wallet adapter, Phoenix access
Context: Spike S6.
Decision: GO for web with **Rise server-side** (Next route handlers), not in the browser. Wallet: Solflare adapter explicit + Wallet Standard (Phantom, Backpack). Browser RPC goes through `/api/rpc` (key stays server-side; mainnet allowlist has no `sendTransaction`).
Evidence:
- Measured: `@ellipsis-labs/rise@0.12.1` bundles in Next 15 client code with no Node polyfills (only a lazy `node:fs/promises` dynamic import, warned on server build). Cost: `/spike` route 159 kB gzip with Rise vs 2.7 kB without → ~156 kB gzip, single-file dist, not tree-shaken. Rise uses `@solana/kit`; wallet adapter uses web3.js v1 → tx bridging needed in M3.
- NOT verified: live trader read. From this Mac, TLS to perp-api.phoenix.trade, docs.phoenix.trade, api.mainnet-beta.solana.com, publicnode, drpc, ankr is reset after ClientHello (SNI filtering: same IP answers with another SNI). mainnet.helius-rpc.com is reachable. Route handler and Node script fail with ECONNRESET. Retry with Helius key/VPN or from Vercel.
- Source-read only (rise `src/api/invite/*`): `/v1/invite/check/{wallet}` returns `whitelisted`; trading capability (CAN_DEPOSIT flag) is granted by `OnboardTraderDelegated`, signed by Phoenix's `trader_onboarder` key via `/v1/referral/activate-tx` (referral code) or `/v1/exchange/send-register-ixs`. So a new account needs Phoenix's co-signature; on a local fork we cannot activate new traders → clone an already-activated trader (A/B).
- Phoenix program from Rise: `EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih` (for A's constants.ts TODO).
Open: CORS of perp-api for third-party origins, and whether the US geo-block covers API reads (pin Vercel function region to EU if so).
Impact: web (route handlers), A/B (fork trader activation), humans (Helius key / VPN).

## D-005 · 2026-12-03 · Agent D · S6 live read: GO via Hawkeye simulate over RPC (REST still blocked)
Context: Follow-up to D-004. Helius `RPC_URL_MAINNET` is now set; perp-api.phoenix.trade is still TLS-reset from this Mac.
Decision: Web reads trader risk **on-chain**: Hawkeye `viewMargin` built with Rise (`buildHawkeyeViewMarginIx`) and run through `simulateTransaction` (sigVerify off) on our mainnet RPC, in a server route handler (`web/lib/hawkeye.ts`, `GET /api/phoenix/trader/[authority]`). Phoenix REST is optional (`?source=rest`). S6 = **GO**.
Evidence:
- `pnpm --dir web spike:rise` (no args = signers of the last 40 Phoenix program txs): 5 of 6 mainnet authorities returned tier/riskState/collateral/MM/IM/uPnL in 300–850 ms, e.g. `stnkwFt5Ao6Kq9QqfuLchMHJDxBSD6sqeJfiqM3aAKr` → Safe, healthy, score 188.7; one authority had no trader at pda 0/sub 0 (`exists:false`).
- `/spike` "Read via route handler" in the browser: OK, live data, 6.1 s cold (exchange account load), ~2 s warm.
- Rise's own RPC metadata bootstrap (`exchangeMetadata.priority: "rpc"`) bursts `getAccountInfo` and gets **429 on Helius free tier**; we load only global config + trader-index + active-trader-buffer headers sequentially and cache them 10 min.
- Mainnet now has **v1 transactions**: `getTransaction` needs `maxSupportedTransactionVersion: 1` (B/C take note).
- Trader PDA seeds confirmed from Rise source: `["trader", authority, [pda_index], [subaccount_index]]` under `EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih`.
[VERIFY] still open: our `score = MM / effective collateral × 1000` vs Phoenix's own score; quote-lot → USD scale (quoteDecimals = 6 read on-chain; assumed 1 lot = 1e-6 USDC); `positionCount` semantics (values like 55–92 look like slot counts, not open positions). Per-position rows need `viewMarginForAsset` / `viewLiquidationPrice` per asset (M2).
Impact: web (route handlers use RPC, not REST). Risk C and rescuer B can use the same Hawkeye-simulate path while REST is blocked (also relevant to A's S2: Hawkeye return data is decodable and cheap).
