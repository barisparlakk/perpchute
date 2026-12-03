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

## D-006 · 2026-12-03 · Agent D · S6 live read: GO via Hawkeye simulate over RPC (REST still blocked)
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

## D-007 · 2026-12-03 · Agent D · Phoenix REST read verified (VPN on); REST and Hawkeye agree
Context: Follow-up to D-006, VPN on. The system resolver still fails for perp-api (`curl: (6) Could not resolve host`, Node `getaddrinfo ENOTFOUND`) while `dig` resolves it, so the calls below pinned the dig IP with `curl --resolve`. That proves the API, not this Mac's DNS.
Decision: Phoenix REST is usable and CORS-open. Keep Hawkeye-over-RPC as the primary source for live tier/score (fewer moving parts, works without REST). Use REST `GET /v1/trader/state/{authority}` for position rows (symbol, size, entry, TP/SL), which Hawkeye only gives per asset.
Evidence (2026-12-03, trader `stnkwFt5Ao6Kq9QqfuLchMHJDxBSD6sqeJfiqM3aAKr`):
- `GET /v1/view/exchange/markets` → 200 in 2.3 s. `GET /v1/trader/state/{a}?traderPdaIndex=0` → 200 in 3.9 s, slot 476963932. `GET /v1/invite/check/{a}` → 200 `{"whitelisted":false,...}`. `Access-Control-Allow-Origin: *`.
- Rise `TraderStateSnapshotResponseSchema.safeParse(response)` → success.
- REST `subaccounts[0].margin`: riskTier `safe`, riskState `healthy`, maintenanceMargin 224369.672098, effectiveCollateral 1211177.978657 (decimals 6) → score 185.2. Hawkeye a few minutes earlier gave Safe / 189.1. Same tier, score within drift.
- Resolves D-006 [VERIFY]s: 1 quote lot = 1e-6 USD (REST `ui` = lots / 1e6). Hawkeye `positionCount` = real open positions (REST lists 55 positions = Hawkeye 55).
- Invite: this trader has `whitelisted:false` yet all capabilities active (flags 63), so the whitelist is not a gate for existing activated traders. Activation of new traders still goes through Phoenix's onboarder (D-004).
Still open: our score formula vs Phoenix's (REST exposes tier, not a numeric score), and the US geo-block for API reads from Vercel.
Impact: web (position rows from REST in M2), risk C (REST `margin` block has `ui` strings, decimals 6).

## D-008 · 2026-12-03 17:30 · Agent C · Liquidatee resolution, tier/margin ladder, no liquidation fee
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

## D-009 · 2026-12-03 19:15 · Agent C · Score triggers sit a fixed, small price distance from liquidation (proposal, needs humans)
Context: Pre-replay checks on the real 30-day liquidation set (`uv run python -m ripcord_risk.replay_checks` → `risk/data/liq/checks.json`). Window 2026-11-03 → 12-03. The scan found 1,365 SOL, 1,999 BTC and 190 ETH liquidation fills, which group into 1,030 SOL, 1,660 BTC and 158 ETH events (1,010, 1,643 and 158 trader-and-market episodes).
Finding (math, then data):
- **Math.** For one position near liquidation, EC(p) = r·Q·L + Q·(p − L) and MM(p) = r·Q·p, where r = MM / notional and L is the liquidation price. So score(p) = 1000·r·p / (r·L + p − L). Size, leverage and starting collateral all cancel out. A score trigger T therefore always fires at the same distance from the liquidation price, set by r alone:

  | Score trigger | SOL / ETH (r = 2%) | BTC (r = 1.25%) |
  |---|---|---|
  | 500 | 2.08% | 1.28% |
  | 700 | 0.88% | 0.55% |
  | 800 | 0.51% | 0.32% |
  | 900 | 0.23% | 0.14% |

  r is MM = ½ IM at max leverage (25× for SOL/ETH, 40× for BTC; D-008).
- **Data.** Time from the last upward crossing of the trigger to the liquidation, on 1m mark closes. Episodes with less than 1 minute are counted out of the market's total:

  | Market | 700 (conservative) | 800 (balanced) | 900 (aggressive) |
  |---|---|---|---|
  | SOL | median 5.7 min; <1 min: 161/1010 | median 1.1 min; <1 min: 498/1010 | median −0.2 min; <1 min: 884/1010 |
  | BTC | median 2.5 min | median 0.5 min; <1 min: 1003/1643 | median −0.3 min |
  | ETH | median 2.4 min | median 0.3 min | median −0.3 min |

  The mark-vs-fill gap at the event bar is 8–11 bps median and 34–61 bps p90. That is as large as the whole 900 band, so 1m data cannot resolve the aggressive preset at all.
Proposal (for Barış + Selim, since `packages/shared/src/policy.ts` and the Guard bounds are shared contracts):
1. Treat the score trigger as "price within x% of liquidation" and pick presets by distance:
   - Conservative 500 (≈2.1% SOL)
   - Balanced 700 (≈0.9%)
   - Aggressive 800 (≈0.5%)

   Or make the presets per market, since BTC's r is smaller.
2. Pitch angle: Phoenix's tier and score only move in the last 1–2% of price, so they warn too late by construction. Ripcord's model is P(liq) from volatility × distance, which warns earlier. The Guard can still verify the score on-chain when it rescues.
3. Replay (M4) reports all presets as defined in policy.ts today, plus the proposed ones, so the humans can choose with numbers. Leads under 1 minute are counted as not rescuable on 1m data. That is conservative, since a bot acts in seconds, but we cannot see inside the bar.
Impact: A (Guard trigger bounds: `triggerScore` 300–980 already allows 500/700/800), D (preset labels/copy), pitch. No contract change until the humans decide.
## D-201 · 2026-12-03 13:25 · Agent B · Spike S4 — shadow simulate: **GO**
Context: SPEC §9 S4. Can we simulate a reduce-only order for a real mainnet trader (no key) and get post-trade health?
Decision: GO, and better than planned. Shadow mode sends ONE `simulateTransaction` (`sigVerify:false, replaceRecentBlockhash:true`) of a v0 tx `[ComputeBudget(1.4M), Phoenix PlaceMarketOrder(flags=ReduceOnly 128, as the trader), Hawkeye view_margin]`. Hawkeye's return data is the trader's margin **after** the order (risk tier, effective collateral, maintenance/initial/cancel/backstop margin, uPnL). There's no need to decode post-state accounts or redo margin math off-chain.
- Fee payer = `HAWKEYE_SIMULATION_FEE_PAYER` (Rise default). The trader authority is just a zero-signature signer.
- Pre-state = `client.rpc.hawkeye.viewMargin(...)`. It matches the REST `/v1/trader/state/{authority}` margin exactly.
- `accounts` config also works (post-state Trader account decodes with `decodeTrader`). Positions live in the ActiveTraderBuffer, so Hawkeye is the simpler source.
- Score = `maintenanceMargin / effectiveCollateral × 1000` (Hawkeye `HawkeyeMarginReturn`, quote lots = 1e-6 USDC).
- Finding traders: Phoenix REST fills (`/v1/trades/{SYM}/fills`) → `getTransaction` signers → `/v1/trader/state/{authority}` (response is `{ snapshot: { subaccounts } }`). Most retail positions are in **isolated subaccounts ≥ 1**. `H9xURRqq…` is a Flight sponsor signer, not a trader.
Evidence: `pnpm --filter @ripcord/rescuer spike:s4` (commit 1cef956), public mainnet RPC, 2026-12-03:
- `BdHBxJ…` sub 4 PEARL, reduce 1/3: score 478.3 → 320.4, MM 65180 → 43340 QL, 147 ms, 61k CU, err=null
- `92dpVU…` sub 1 SOL, reduce 25%: score 455.4 → 343.3, MM 790440 → 592740 QL
Safety: the script has no keypair, and its own `rpc()` helper has a method allowlist (`getTransaction, getLatestBlockhash, simulateTransaction, getAccountInfo`). The Rise client's transport bypasses that helper. M2 must guard both: wrap/inject the transport the SDK uses (or a fetch guard that rejects `sendTransaction`), plus a startup assertion that no signer is loaded in shadow mode, with a test for each.
Impact: rescuer (shadow M2 builds on this); web `/shadow` can show the before/after from rescuer events. Facts for `packages/shared/src/constants.ts` (owner A/humans): `PHOENIX_PROGRAM_ID = EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih` (Rise `PHOENIX_PROGRAM_ADDRESS`), `PHOENIX_API_URL_DEFAULT` ✅ `https://perp-api.phoenix.trade`.
Process: the root `pnpm-lock.yaml` is humans-only. Agents never commit it; Selim/Barış update it on main during the 10:00/22:00 merges.

## D-202 · 2026-12-03 13:25 · Agent B · Spike S3 — local mainnet fork + price crash: **GO (Surfpool, native Windows)**
Context: SPEC §9 S3. This PC had no Solana toolchain. Selim approved the official Surfpool v1.9.0 Windows release (`surfpool-windows-x64.tar.gz`, sha256 `bc2dc362…c394c3` verified), installed at `C:\Users\ASUS\tools\surfpool\surfpool.exe`. LiteSVM npm has no win32 build.
Decision: GO on Surfpool lazy mainnet fork: `surfpool start --network mainnet --no-tui --no-studio --no-deploy -y` (RPC 127.0.0.1:8899). No explicit clone list is needed, because Surfpool fetches every account on first touch. Proven on a FRESH fork with a FRESH in-memory keypair: airdrop + USDC → RegisterTrader → deposit 100 USDC → 1500-lot (15 SOL, ~10x) SOL long → mark crash in 1% steps. Hawkeye walks the full ladder:
`safe 198 → (−6%) safe 455 → (−7%) at_risk 596 → (−8%) cancellable 865 → (−9%) liquidatable 1625 → (−10%) high_risk`.
Reduce-only 25% sell (the order a rescue sends) **fills on the fork at tier `liquidatable`** (mark −6%, score 1009 → 198, 195k CU; no price-band rejection), but see the stale-book caveat below.
Accounts touched (lazily cloned from mainnet): Phoenix `EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih` · Hawkeye `RiSeVw3ZjNfsaXPRb4mgaqYaEEt41pNNJoDvVh7pgQj` · GlobalConfig `2zskx2iyCvb6Stg7RBZkt1f6MrF4dpYtMG3yMvKwqtUZ` · PerpAssetMap `2nHGAaEw3D5dd4hVueaUNoygkQFmoeKqRQWnSPqSMFUC` · GlobalTraderIndex `HCrPXLByGqRh2szQi3gj7oRdRVBNi1gccAyn4CQCT3HK` · ActiveTraderBuffer `2U32rSzzrQS3eVmGHsnbw5kcqKF3wQXpHGd3hMq5YJok` · GlobalVault `csZXgw2G58hbiWc9ndxaxrQVYVvqdXgQzYLuznEzHJu` · Phoenix USD mint `PhUsd11YkbjSaWjFncfAAmatntsjx3MgDR9B6g1ks3A` · Ember program/state · SOL orderbook `71Si24E4uc3oCaPbPZTozC1ptSNNqygjjebxSmErSsC2` + spline `EVhkquLbfm5rDRXtZu9FoyDSXX5mYq2EYU6yD8zfKEqM` · makers' trader accounts · USDC mint `EPjFWdd5…Dt1v`.
Accounts OVERRIDDEN (fork cheats, `rescuer/spikes/fork-cheats.ts`):
1. **PerpAssetMap** via `surfnet_setAccount`. Each asset is a 1568-byte slot after its 16-byte symbol key. `markPrice.price` = (slot u64, ticks u64) at value+16; book/perp components repeat the pair at +184 and +264. `finalizedMarkPrice` is 0 for SOL (unused). Crash = rewrite those pairs. **Freshness:** nothing cranks the oracle on a fork, so orders fail `OracleMarkPriceUnavailable` ~500 slots after start. Every recent-slot/unix-ts u64 in the first 1000 bytes of **every** asset's value is refreshed to now; makers touch other markets, so all markets must be fresh.
2. **New Trader account capability flags** (u32 @ byte 96; layout disc8+seq16+key32+authority32+collateral8). Fresh registrations get `0x06` (place orders only). Deposit then fails `TraderCapabilityDenied`, which is the mainnet invite/activation gate. Activated mainnet traders show `0x3E`; the fork cheat sets `0x3E`.
3. USDC token account via `surfnet_setTokenAccount`, SOL via `requestAirdrop`.
Caveats for M3/M4:
- The cloned book is frozen. Each fill eats real cloned liquidity, and fork state persists, so restart Surfpool between demo runs (~5 s).
- **The book does NOT follow our mark crash.** In the −6% rescue test the reduce-only sold into the stale bids ~6% above the mark, and EC jumped 18 → 74 USDC (not realistic). For M4 numbers to be honest, `crash.ts` must also shift the SOL book/spline (or replace makers' quotes). Until then the rescue *mechanics* are proven, the *PnL* is not.
- `setMarks` read-modify-writes the whole 1.6 MB PerpAssetMap. With the rescuer sending txs concurrently, any write to that account between the read and the write is lost. M3 should keep cheats in one process and pause during sends, or patch only the price block.
- Orders need `ComputeBudget` ≥ 500k CU (sweeping many makers; 200k default fails).
- Agent A's Guard can be deployed to the same Surfpool. Its CPI test can use a seeded trader from `s3-fork-seed.ts`.
Evidence (fresh fork each, commit after cc8e4be): ladder = `pnpm --filter @ripcord/rescuer spike:s3:seed -- --usdc 100 --lots 1500`, then `pnpm --filter @ripcord/rescuer spike:s3:crash -- <authority> 0 SOL --drop 12 --steps 12`; rescue fill = `spike:s3:seed -- --usdc 100 --lots 1500 --rescue-test 6`.
Impact: B M3 (`scripts/fork.sh` = surfpool start + cheats, `seed-position.ts`, `crash.ts`) builds directly on these spikes. A: Surfpool is available natively. D: fork RPC = `http://127.0.0.1:8899` (`RPC_URL_FORK`).

## D-203 · 2026-12-03 · Agent B · Fork: book moves with the mark, mark keeper, one-command fork tooling (M3)
Context: D-202 caveats. The cloned SOL maker book stayed at pre-crash prices, so rescue fills were unrealistic (EC 18 → 74 USDC). Marks go stale ~500 slots after fork start.
Decision:
- **Book move.** SOL makers quote through the SplineCollection (`EVhkquLb…KEqM`): 112-byte header, then 1336-byte splines. Offsets: isActive +32, midPrice +40 (ticks), userUpdateSlot +64, bidFilled +88, askFilled +96, 10×48-byte bid regions at +120 and ask regions at +600 (filledSize u32 +32, hiddenFilledSize +36). `movePrice` sets the mark and multiplies every active spline's midPrice by newMark/oldMark (mid 0 stays 0), refreshes userUpdateSlot and resets fills, which refills the book. Every write is self-checked against the SDK's `decodeSplineCollection`; on mismatch it refuses to patch.
- **Mark keeper** (`scripts/mark-keeper.mts`, started by `fork.sh`): every 20 s it refreshes slot/timestamp words for all markets and the SOL quotes' userUpdateSlot, without changing prices or refilling. It is a separate process: the rescuer never cheats.
- `seedTrader` refills the book before each twin's order, so both twins get identical entries.
- Scripts are `.mts` (root package.json is not ESM) and import only `rescuer/src/fork/index.ts` so dependencies resolve from `rescuer/`.
Evidence (fresh fork, commit 5a2f523):
- `fork:seed -- --usdc 100 --lots 1500`: both twins are Safe, score 194.3, EC $99.66 (before the refill, the second twin failed `MarginInsufficient`).
- `fork:crash -- --market SOL --drop 8 --steps 4`: 194 → 237 → 306 → 439 → **806 Cancellable** at −8%, identical for both twins.
- `fork` mode `--once`: local plan ReduceOnly 375 lots (25%, capped), expected score 604.
- `fork:reduce -- --lots 375` on the protected twin: **EC $22.11 → $19.78, score 806 → 675**. Spread and fees cost $2.33, which is realistic (versus the old +$56 jump).
Caveats:
- The planner's slippage-free estimate (604) is optimistic; the real result was 675. C's planner (or the executor) should price the spread in, or re-check and step again.
- `setMarks` read-modify-writes the whole PerpAssetMap, and the keeper and crash run as two processes. A write landing between one process's read and its write is lost, and that includes on-chain order updates to the map. The window is milliseconds per 20 s tick and has not been seen in runs. M4 should pause the keeper around sends, or run it in-process.
- Windows: `TaskStop`/killing the bash wrapper skips `fork.sh`'s trap and leaves `surfpool.exe` and the keeper's `node.exe` running. Find them with `Get-CimInstance Win32_Process` (command line contains `surfpool` or `mark-keeper`) and stop them. Ctrl-C in a terminal runs the trap.
Impact: D (demo): `fork:up` → `fork:seed` → `fork` → `fork:crash` gives honest split-screen numbers. C: real reduces cost ~10% of EC at −8%; see the planner caveat above. A: deploy Guard into the same Surfpool (INTEGRATION in `fork.sh`).
**D-203 amendment (same day, Agent B): the reduce cost is a fork artifact, not a spread.** This replaces the "realistic" wording and the planner caveat above. From the reduce return data, the fill was $58.76 against a mark of $59.38 (−1.0%). Without any crash (mark restored to the seed price), reduce-only sells of 50 and 375 lots fill −1.5% to −1.7%, while a 375-lot buy fills +0.07%. Live mainnet (`/v1/view/orderbook/SOL`) has hundreds of SOL bid within 1–2 bps of the mid. Spline mids do track the mark after `movePrice`, but on the fork the bid side does not fill near the mid. The cause is not yet known; suspects are maker position limits or maker margin on the cloned accounts. Consequences:
- The ladder and tiers are unaffected.
- Fork rescue EC cost is overstated (~$2 per 25% reduce at 1500 lots).
- C's slippage-free plan estimate is fine.
- Also, repeated ratio moves let mids drift a few ticks from the mark (rounding). `movePrice` should anchor mids to the mark instead.
Both items are open in STATUS B.
**D-203 amendment 2 (Agent B, investigation paused for handoff).**
- **Cause of the fork sell gap:** each spline's fill cursors are `bidOffset` +72 and `askOffset` +80, the index of the current region. Refill reset filled sizes but not the cursors, so makers kept quoting from their deepest region. Refill now resets the cursors, but only for sane quotes: mid > 0 and every region within ±mid. Maker `CWV7…`'s placeholder region at offset 1e8 panics Phoenix's quantities math if re-armed. Result: the 375-lot reduce at −8% fills at $59.02 against a $59.05 mark (−0.05%).
- **New blocker for honest post-trade numbers:** any trade makes Phoenix recompute the SOL mark from its oracle. Measured: mark 5905 held for 27 s through keeper ticks, then went to 6416 right after a 10-lot trade. So after the first rescue fill, Hawkeye sees the pre-crash price again (EC jumped $22 → $80). Next: find the oracle/price-source inputs the program reads (other PerpAssetMap price fields or oracle accounts) and override them in `movePrice` as well. Also, `movePrice` now anchors the book to its median mid, and the mark keeper runs every 10 s: a view rejected a mark only 64 slots old.

## D-204 · 2026-12-03 · Agent B · Fork crash holds through trades: move oracle inputs and resting CLOB orders too
Context: D-203 amendment 2. After the first rescue fill, the SOL mark snapped back to pre-crash, and some sells panicked Phoenix.
Findings:
- **Mark inputs.** On every trade Phoenix recomputes `markPrice` from 5 spot prices, 5 perp prices and the book component (clamped mid, best bid, best ask, last trade). Each is a (slot u64, ticks u64) pair in the asset's PerpAssetMap value. The oracle "accounts" in `oracleData` are empty system accounts and are not passed to orders, so nothing is read live.
- **Resting CLOB orders.** The market account `71Si…` holds ~160 resting mainnet limit orders that never expire. After a crash they sat ~8% away from the mark. A sell matched them, giving a fake EC gain (+$57) or a panic in `program-core/math/src/quantities` (bisected to the matching path; restoring the oracle inputs alone did not help).
Decision: `movePrice` now does four things:
1. Scales every decoded mark-input pair by the same ratio, located by its exact 16 bytes in the asset value.
2. Scales the splines from their median mid, as in D-203.
3. Refills spline cursors only for sane quotes.
4. `shiftClob` shifts every resting order by the constant delta that puts the CLOB mid on the new mark. Orders are found by their unique 16-byte orderId (also the tree key). The mapping runs from the lowest price up, so prices stay ≥ 1 and strictly increasing and the tree order is preserved. The result is verified by re-decoding before the write.
`send` now reports the panic location.
Evidence (fresh fork):
- seed 100 USDC / 1500 lots → crash −8% in 4 steps: both twins Cancellable 738.
- Reduce-only of 375 lots on the protected twin fills at −0.07% vs mark. EC $23.62 → $23.43, score 738 → 558. The local planner's slippage-free estimate (~554) is now close.
- The mark stays at 5814 after the trade and 25 s later. Split screen: protected AtRisk 558 vs unprotected Cancellable 738.
Supersedes the open item in D-203 amendment 2. The keeper/crash PerpAssetMap race (D-203) remains: pause the keeper around sends.

## D-205 · 2026-12-03 · Agent B · M4 fork executor: Guard deploy without a keypair, on-chain policy wins
Decision:
- **Deploy.** `scripts/deploy-guard.mts` (and `fork.sh` when `GUARD_SO` is set) loads A's `ripcord_guard.so` into Surfpool as an executable account owned by BPF Loader 2 at the fixed ID `B2MAoFHC…vx8`, via `surfnet_setAccount`. No program keypair is needed. The `.so` path is read from env and never copied into git.
- **Protection setup** (`scripts/protect.mts`, standing in for the web app on the fork): `initialize_config` (fork admin key), then `create_protection(policy)` and Phoenix `DelegateTrader(newPositionAuthority = Protection PDA)` in one tx, then `fund_escrow`. The fork demo uses the `conservative` preset (trigger 700), because −8% reaches ~740.
- **Executor** (`rescuer/src/executor/`): it reads the Protection account and enforces the **on-chain** policy before sending (active, cooldown, trigger). It caps size at `max_step_bps`, sets the limit price to mark ∓ `max_slippage_bps`, and allows one in-flight rescue per trader. The `rescue` accounts follow the IDL order (D-105), with GTI then ATB accounts as writable remaining accounts. `RescueExecuted` is decoded into the shared `RescueEvent`. Guard error codes map to their IDL names.
- **Keeper race (D-203).** The executor writes `rescuer/data/fork/keeper.pause` around each send and waits 1.5 s for a running tick to finish. The keeper skips ticks while the file exists; it ignores the file once it is older than 60 s.
- The IDL is a copy in `rescuer/src/executor/` (`// INTEGRATION`: switch to `packages/shared/idl` after A's branch merges).
Evidence (fork, A's build of 55aa93d):
- `fork:guard`, then `fork:protect`: config, protection `4LEM96…` and a 5 USDC escrow are created. Create + delegate landed in one tx.
- `fork --once --preset conservative` on a twin at Liquidatable 1335: local plan 20% (225 lots), limit 5635 vs mark 5691 (1% band). The Guard returns `NotImplemented` (6017) after its pause, active, cooldown and account-count checks.
- 19/19 tests pass, including the IDL account order, the RescueParams byte layout, event decode and the Protection/policy round trip.
Note for the demo: the score ladder is steep near liquidation (574 → 1335 for a −2% move at 1125 lots). Crash in ≤1% steps and keep `POLL_MS` short, so the rescuer acts between 700 and 1000.

## D-206 · 2026-12-03 · Agent B · Telegram notifier on the plain Bot API, no grammy
Context: the B prompt suggests `grammy`. Adding a dependency changes the root `pnpm-lock.yaml`, which only the humans commit. The notifier needs only `sendMessage` and `getUpdates`.
Decision: `rescuer/src/notifier/telegram.ts` calls the Bot API over `fetch`:
- Long-poll `getUpdates` for `/start <authority>` (base58 checked), `/stop` and `/help`. Subscriptions are persisted in `rescuer/data/telegram-subs.json` (gitignored).
- Messages: "⚠️ <tier>" when a trader enters a risk tier (again only when it gets worse, or after 10 min), and "🪂 Ripcord pulled: closed N lots SOL, score a → b (tier → tier), bounty $x" from `RescueEvent`.
- Shadow messages are labelled "shadow simulation, nothing sent" and go only to that trader's own subscribers, never to the broadcast chat, since shadow watches strangers' mainnet accounts.
- Env: `TELEGRAM_BOT_TOKEN` (secret; it appears only in the request URL and is redacted from every error and log) and optional `TELEGRAM_CHAT_ID` (demo broadcast chat). An empty or placeholder token turns the notifier off with a warning instead of failing startup.
Evidence: 5 tests against a mocked Bot API (subscribe/persist/offset, receipt text, dedupe rules, shadow routing, token redaction, config tolerance); 24/24 pass. The fork run with no token is unchanged. **Not yet tested against the real Telegram API: it needs a bot token from a human.**

## D-207 · 2026-12-03 · Agent B · First end-to-end rescue on the fork: GO
Context: Guard `rescue` body from A (agent/a-guard 605c273, .so sha256 `2f37e4c3…1a99`), deployed with `fork:guard`; protected twin `3C9crEjg…` under protection `4LEM96…` (conservative: trigger 700, step 20%, bounty base $0.05 + 10 bps, escrow 5 USDC).
Evidence (`pnpm --filter @ripcord/rescuer fork:rescue`, which uses the real ForkExecutor):
| # | tx | position | score (RescueExecuted) | tier | bounty (atoms) | positionValue (quote lots) | CU |
|---|---|---|---|---|---|---|---|
| 1 | `47tFKAGJ…7exMU` | 1125 → 900 | 1334 → 1080 | Liquidatable → Liquidatable | 178,047 | 640,237,500 → 512,190,000 | 274,483 |
| 2 | `7FnW5Eo8…5TBxW` | 900 → 720 | 1080 → 872 | Liquidatable → Cancellable | 152,438 | 512,190,000 → 409,752,000 | 274,261 |
- Escrow 5,000,000 → 4,821,953 → 4,669,515 atoms; the rescuer's USDC rose by exactly the same amounts.
- **[VERIFY] closed: 1 quote lot = 1 USDC atom (1e-6 USD).** In both runs, bounty = 50,000 + 10 bps × Δ positionValue exactly: 50,000 + 128,047 = 178,047, and 50,000 + 102,438 = 152,438.
- Before these two, the first attempt simulated `HealthDidNotImprove` (6011, rescue.rs:172) right after the redeploy, with the same state and plan (225 lots). The next run, about 40 slots later, landed. The cause is not yet known; A should check the post-health read. This is not reproduced.
- `send` prints the full simulation logs on failure when `FORK_SEND_LOGS=1` (fork debugging aid).

## D-208 · 2026-12-03 · Agent B · `pnpm demo`: one-command split screen on the fork (M6)
Context: M6. The video needs one command: fork → seed → protect → rescuer → crash, protected vs unprotected twin side by side.
Decision: `scripts/demo.mts`, run as `GUARD_SO=<A's .so> pnpm demo -- [--drop 20] [--step 1] [--fine 0.5] [--fine-from 400] [--interval 5] [--preset conservative] [--fresh] [--keep-crash] [--stop-fork]`.
- **Fork:** the demo reuses the fork on :8899 when one is up. It redeploys the Guard from `GUARD_SO` and restarts the mark keeper if the keeper is idle. Otherwise it starts `scripts/fork.sh` detached. `--fresh` restarts the fork. Each run seeds **new** twins (`seed-position --tag`, keys `.keys/fork-{protected,unprotected}-<tag>.json`), so earlier positions never stack.
- **Rescuer:** the real CLI in fork mode (`src/cli.ts --mode fork`, poll 2 s, SSE on :8787). Its log goes to `rescuer/data/fork/demo-rescuer.log`. The demo prints `RESCUED` lines, and each distinct failure or window-cap skip once.
- **Crash:** the demo moves the price in-process with `movePrice`, the same function as `fork:crash`. Steps are 1% until either twin's score passes 400, then 0.5%, because the ladder is steep near liquidation (D-205). The demo waits while the executor's keeper pause file is fresh. The crash stops once the **unprotected twin is Liquidatable** (`--drop` is only a cap), then holds 15 s. Summary and timeline are written to `rescuer/data/demo-last.json`. The price is then **restored** to where the run started, so every run on a reused fork starts from the same price; with a fixed −9% the second run started 18% lower and never reached the trigger.
- **Shared file:** root `package.json` gets one line, `"demo": "node rescuer/node_modules/tsx/dist/cli.mjs scripts/demo.mts"`. It needs neither pnpm on PATH nor corepack; run it with `pnpm demo` or `npm run demo`.
Fixes found on the way (all fork-only):
- **Fork clients load the Rise exchange snapshot once** (`exchangeMetadata.rpc.pollIntervalMs: 0`, no TTL refresh). Each Rise client re-reads every market every 5 s. On a lazy Surfpool fork, accounts that mainnet lacks go remote on every read. Four clients flooded Surfpool's mainnet fetch queue until `GetAccountInfo … did not answer within 60s`. The demo crashed, and seeding failed with "Internal error". Marks, books and traders are read from accounts, so nothing we use goes stale.
- **`readyForkClient()`** returns a client only after its snapshot has loaded, retrying with fresh clients. A Rise client whose first load failed stays rejected for good, and an un-awaited rejection kills the process. The CLI (fork mode) and all fork scripts use it.
- **Rise 0.12.1 bug, worked around:** an exchange snapshot loaded from RPC (rather than Phoenix's HTTP API) sets `usdcMint` to `canonicalTokenMintKey`, which is PhUSD (`rise/dist/index.js` RPC snapshot source). Deposits then send PhUSD as Ember's input, and Ember fails "Input mint mismatch" (6010). Whether a client got the API or the RPC snapshot made seeding look randomly flaky. `readyForkClient()` serves a snapshot copy with `usdcMint = EPjF…Dt1v`; the snapshot itself is frozen. Verified: the Ember deposit now takes the trader's USDC ATA (100 USDC) as input. Worth reporting upstream. **D (web) builds deposits with Rise too: check `usdcMint` if it uses an RPC-only client.**
- `send()` retries only an RPC-level simulate failure (Surfpool "Internal error" when its mainnet fetch times out) once after 1.5 s. A simulation that ran and failed is never retried, so Guard errors (e.g. the D-207 `HealthDidNotImprove` flake) stay visible.
- `fork.sh` waits up to 150 s for the keeper's first refresh on a cold fork (was 45 s).
- **Guard deployed as an upgradeable program** (`deploy-guard.mts`): it writes the Program and ProgramData accounts, with upgrade authority = `.keys/fork-admin.json`, and prints the `.so` sha256. A's uncommitted D-110 work makes `initialize_config` require the Guard's ProgramData with upgrade authority = admin; a BPFLoader2 deploy would fail that on a fresh fork. `initializeConfigIx` passes it as the 2nd account, per A's 4fb2c4d IDL; the IDL copy is refreshed from 4fb2c4d and an IDL-order test was added (26/26).
- **Executor fits the Guard rolling window** (`rules::apply_window`): it reads the step bps (rounded up) used in the current 216,000-slot window, cuts the step to `max_total_bps − used`, and skips with "window cap reached" when nothing is left. Before, it retried `WindowCapExceeded` (6008) every poll, and every retry paused the mark keeper until the mark went stale (`OracleMarkPriceUnavailable`). Unit test added (25/25).
Evidence (fresh fork, then reuse runs; conservative preset; 100 USDC, long 1500 lots SOL each):
| run | crash | protected (final) | unprotected (final) | rescues |
|---|---|---|---|---|
| fresh fork (before the window fix) | −10% | 3 rescues 1500→1200→960→768; Cancellable 881 at −9%, then Liquidatable past the window cap | HighRisk at −9.5% | 737→598, 857→693, 1093→881; bounties $0.24 + $0.20 + $0.17 |
| reuse, fixed −9% (605c273 `.so`) | −9% | **AtRisk 636, 960 lots** | **Liquidatable 1037, 1500 lots** | 811→652 (`TfrSmjn6…`), 790→635 (`2dSMR5Lc…`); $0.22 + $0.19 |
| reuse, until Liquidatable, upgradeable deploy (A's WIP `.so` sha256 `10470204…7587`) | −11.5% | **Cancellable 676, 960 lots** | **Liquidatable 1179, 1500 lots** | 716→576 (`4VBT8Tzn…`), 839→676 (`2heBECUG…`); $0.19 + $0.16 |
| same, repeated (price restored in between) | −11.5% | Cancellable 676, 960 lots | Liquidatable 1179, 1500 lots | identical scores; new sigs `57x6VRUL…`, `61JdCwVQ…` |
| **`--fresh` cold fork, A 4fb2c4d (D-110 config init)** | −8% | **Cancellable 687, 960 lots** | **Liquidatable 1197, 1500 lots** | 734→593 (`5eHV5GJi…`), 853→686 (`wmCVLhsU…`); $0.24 + $0.20 |
- No liquidator bots run on the fork, so the unprotected twin is shown Liquidatable (on mainnet it would be liquidated). The narration says so.
- Public mainnet RPC only. With a Helius URL as `FORK_DATASOURCE`, cold starts would be faster. It is opt-in for a human, because Surfpool's errors print the datasource URL, key included.
- **Guard build:** A's `target/deploy/ripcord_guard.so` is rebuilt in place. By the last runs it was A's D-110 build, since committed as 4fb2c4d (sha256 `10470204…7587`, 371,576 bytes), not 605c273 (`2f37e4c3…1a99`, 360,120 bytes). Its changes are additive (new errors 6020/6021, a `GuardPausedChanged` event, `set_paused`), so `RescueExecuted` decoding is unaffected. The demo prints the sha of whatever it deploys.
- `stopFork()` kills only the surfpool on our `--port`, plus our mark keeper and fork-mode rescuers. A stale rescuer is killed before each run, and the rescuer is stopped on any exit.
- Not verified: the "keeper idle → restart" branch on a reused fork; redeploying a *changed* `.so` onto a reused fork (Surfpool's program cache). **A new Guard build ⇒ `pnpm demo -- --fresh`.**

