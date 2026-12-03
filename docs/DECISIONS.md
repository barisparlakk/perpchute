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

## D-005 · 2026-12-03 14:55 · Agent C · S5 Phoenix data sources: GO (real liquidation events)
Context: Follow-up to D-003. perp-api.phoenix.trade became reachable from the dev Mac on Dec 3 afternoon. It still drops some connections in bursts (resets, refused), so the client now retries with backoff and the scans pause between pages.
Decision: **GO for real liquidation events** from `GET /v1/trades/{symbol}/fills`, labelled `dataSource: "phoenix-rest"`. Window: **2026-11-03 00:00 UTC → 2026-12-03 00:00 UTC** (30 days, fixed so runs are reproducible). Markets: SOL, BTC, ETH first.
Evidence (run 2026-12-03, `risk/data/probe_report.json`, `uv run python -m ripcord_risk.probe`):
- `/fills` rows have `instructionType`, and `LiquidateViaMarketOrder` appears in them. Last 24h before the run: SOL 104 liquidation fills of 6,410, BTC 237 of 8,366, ETH 19 of 2,220. SOL fell from about 72.6 to 64.9 that day, so this was a sell-off day; the 30-day count will be reported after the scan, not extrapolated from it.
- `/fills` honours `startTime`/`endTime` (ms), returns newest-first, caps at 1,000 per page (asking for 5,000 still returned 1,000), uses a cursor, and reaches back at least to 2026-08-15. It cannot filter by instruction, so we scan every fill (about 7–9 pages per market per day).
- `/v1/candles/{symbol}` works with bare symbols (`SOL`, not `SOL-PERP`), times in ms, and has both trade and mark OHLC. 1m, 5m and 1h all work. Over 2,500 bars in the range returns HTTP 400, so requests are chunked.
- Fill rows do **not** name the liquidated trader, the liquidation price, or the account state before liquidation.
Not yet proven: who the liquidatee is, through Helius `getTransaction` plus the per-user liquidation history. Spike in progress; result goes in the next entry. If it fails, the replay uses real liquidation events and real mark-price paths, with the liquidation fill price as a stand-in for the liquidation price. The account state is then assumed and labelled as assumed, and pitch numbers say so.
Impact: C (replay data path). The synthetic fallback is not needed for events.

## D-006 · 2026-12-03 17:30 · Agent C · Liquidatee resolution, tier/margin ladder, no liquidation fee
Context: Follow-up to D-005. To replay a liquidation we need to know who was liquidated, how Phoenix tiers work, and what a liquidation costs the trader.
Decision / facts (all run against mainnet on 2026-12-03):
- **Who was liquidated:** Helius `getTransaction(sig)` has a program log line `Position side for trader [32 bytes] on asset N: Long|Short`. The bytes are the liquidated **trader PDA**, and `GET /v1/view/trader/{pda}` returns its `authority`. Cross-checks: our PDA derivation from that authority gives the same PDA; `/v1/users/{authority}/liquidation-history` has the same `signature` with `side: LONG`, and the fill's `baseQty` is −6.54. On the first 55 SOL events: one target per tx, the log side matches the fill-sign side 55/55, and an authority was found 55/55. Pipeline: `risk/ripcord_risk/data/liquidations.py` (`scan`, `resolve`, `summary`).
- **Tier ladder** (Rise SDK `src/margin/compute.ts` `computeRiskTier`), comparing EC to margins:
  - EC < highRisk → HighRisk
  - EC < backstop → BackstopLiquidatable
  - EC < MM → Liquidatable
  - EC < cancel → Cancellable
  - EC < IM → AtRisk
  - otherwise Safe

  Our score MM/EC×1000 therefore hits 1000 exactly at Liquidatable.
- **Margin ladder** (from `/v1/view/exchange/market/{sym}`): IM = notional / maxLeverage of the tier. `riskFactors` in bps of IM:
  - maintenance 5000 (MM = ½ IM)
  - cancelOrder 7500
  - backstop 2000
  - highRisk 1000

  For SOL, max leverage is 25×, so MM = 2% of notional. The real BTC position matches: MM/notional = 1.25%, half of a 40× IM. On the score scale, AtRisk starts at 500 and Cancellable around 667–714. `baseLotsDecimals` (SOL: 2) converts base units to lots.
- **No liquidation fee:** Decoded with the SDK's own decoders on account bytes fetched through Helius. `GlobalConfiguration` (PDA seeds `["global"]` = `2zskx2iy…`) has `globalLiquidationFeeBps = 0`. `PerpAssetMap` has 115 assets, none with `hasLiquidationFeeOverride`, and `liquidationFeeBps = 0` and `liquidationMarginToleranceBps = 0` everywhere. Data check: fill `quoteQty` 419.3269 × (1 − 0.035% taker × 0.9 fee multiplier) = 419.1948, which equals `quoteLotsFilled` 419194812 in the liquidation history. The liquidated trader paid only the normal taker fee.
- **Liquidation price stand-in:** our liq-price formula (solve EC(p) = MM(p)) reproduces Phoenix's `liquidationPrice` on a real account: 44875 vs 44874.
Impact:
- **Pitch (Barış):** "$ saved" can't be "avoided penalty", because there is none. It has to be the counterfactual on the real price path: rescued (partial close earlier, keep the rest) vs liquidated (whole position closed at the liquidation fill). It's reported per horizon (1h/4h/24h), can be negative, and its parts are shown separately. Backstop liquidations (`haircutRateBps`) may carry a real penalty; still to measure.
- **A/B:** score 1000 = MM boundary is now verified, and the tier thresholds in score terms depend on the IM/MM ratio (2× on observed markets). `sizeLots` must be in lots (base × 10^`baseLotsDecimals`).
