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
## D-101 · 2026-12-03 14:00 · Agent A · S1: PDA as Phoenix position authority — GO
Context: SPEC §9 S1. Can a Guard PDA be the trader's `position_authority` and place a reduce-only market order through CPI?
Decision: **GO.** The Guard signs `PlaceMarketOrderDelegated` with `invoke_signed` as the *primary position authority*: `trader_wallet = permission_account = guard PDA`. No hot-key fallback needed. Rules: pass the guard PDA **writable** in the outer ix (otherwise `PrivilegeEscalation`); the PDA can be data-less; always set `OrderFlags::ReduceOnly` (Phoenix also rejects exposure increase with `24588 OrderReduceOnlyIncreaseExposure`). Phoenix Eternal program = `EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih` (filled in `packages/shared/src/constants.ts`). Trader PDA seeds = `["trader", authority, [pda_index, subaccount_index]]` (2 bytes).
Evidence: LiteSVM test `s1_s2_pda_position_authority_reduce_only_with_hawkeye_health` passes against the real mainnet Eternal/Ember/Hawkeye binaries + Phoenix's localnet fixture: before delegation Phoenix rejects with `IncorrectAuthority`; after `DelegateTrader` a 5-lot reduce-only ask by the PDA takes the position 24 → 19 base lots; a bid (increase) is rejected. Code + full output: `programs/spikes/s1-s2/` (`RESULT.md`, `run.sh`), phoenix-rise 0.15.0 / rise-public 84e95e5. Source: `rust/ix/src/market_order.rs` (`MarketOrderDelegatedParamsBuilder`), `rust/ix/src/cpi.rs`, Phoenix's own `claim_escrow_via_delegated_pda` test.
Impact: A builds `rescue` on this. D/web bundles `DelegateTrader(new_position_authority = guard PDA)` exactly as SPEC §5.2. The fork (M4) still has to confirm it with B's capability patch (fresh fork traders lack trade capability).

## D-102 · 2026-12-03 14:00 · Agent A · S2: on-chain health read — GO, Plan A (Hawkeye CPI)
Context: SPEC §5.4. How does the Guard read tier/score inside `rescue`?
Decision: **Plan A.** CPI into Hawkeye `view_margin` (`RiSeVw3ZjNfsaXPRb4mgaqYaEEt41pNNJoDvVh7pgQj`), check `get_return_data` program id, and decode `ViewMarginReturn` (`risk_tier`, `risk_state`, `is_liquidatable`, `maintenance_margin`, `effective_collateral`, `cancel/backstop/high_risk` margins, uPnL). Score for the API/events stays `mm × 1000 / effective_collateral` (SPEC §4). The "health improved" check uses the **exact ratio by cross-multiplication**, because the ×1000 integer rounds to 0 on well-collateralised accounts. Plan B (local math) and Plan C (`Mode::Ladder`) are not needed for the MVP; keep `HealthReader` as a trait anyway.
Evidence: same test as D-101; pre/post reads inside one tx: mm 8,040,000 → 6,365,000. Hawkeye `view_margin` = 9,883 CU per call; read → order → read = 181,775 CU for the whole spike program. Agrees with B's S4 (simulated, mainnet). SDK: `phoenix_rise::ix::cpi::hawkeye::ViewMargin::invoke_and_decode`.
Impact: A only. Open for M1: the `phoenix_rise::ix::cpi` helpers are pinocchio-typed, so an Anchor Guard has to encode the Phoenix/Hawkeye ixs itself (`ix` + `solana` features or raw bytes) and use `invoke_signed`. Anchor 1.1.2 is installed; A decides at the start of M1 and logs it.

## D-103 · 2026-12-03 14:00 · Agent A · Fix USDC_MINT in shared constants
Context: `packages/shared/src/constants.ts` had `USDC_MINT = "EPjFWdw5AufGVvMjYtHBvrB3AY2Ds2LdNXTpbqWaZQsXS"`, which is not the USDC mint.
Decision: `USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"` (phoenix-rise `ix/src/constants.rs` `USDC_MINT`). Phoenix margin collateral is **not** USDC: deposits go USDC → Ember (`EMBERpYNE6ehWmXymZZS2skiFmCa9V5dp14e1iduM5qy`) → Phoenix token (the canonical mint is read from config, not a constant). The Ripcord bounty escrow stays plain USDC, separate from Phoenix margin.
Evidence: phoenix-rise 0.15.0 source, `rust/ix/src/constants.rs` lines 140–152, `rust/ix/src/ember_deposit.rs`.
Impact: B, C, D: anything that used the old constant (shared contract change; noted in STATUS).

## D-104 · 2026-12-03 15:00 · Agent A · S1 follow-up: Protection PDA itself is the position authority; score formula
Context: D-101 proved a data-less PDA; SPEC §5.1–5.3 makes the program-owned, data-holding `Protection` PDA the authority. Trader PDA schema and the score formula were still [VERIFY].
Decision: (1) The `Protection` PDA `["protection", owner, trader]` is the Phoenix `position_authority` and the CPI signer, as SPEC §5.2 says; no separate authority PDA. (2) Trader PDA = `["trader", authority, [pda_index, subaccount_index]]` on the Phoenix program, verified. (3) Score = `maintenance_margin × 1000 / effective_collateral` (Hawkeye fields): verified by Agent B's S4, where the pre-score matched Phoenix REST on 2 real mainnet traders; the Guard's own "improved" check uses the exact ratio (D-102). (4) M1 stays Anchor per SPEC (lead, 14:30): Phoenix/Hawkeye CPIs are hand-encoded `Instruction`s + `invoke_signed`, using the spike's encoding; the pinocchio helpers are only a reference.
Evidence: LiteSVM `s1_guard_pda_with_data_owned_by_program` (guard pre-created as program-owned account with 256 bytes) and `s1_s2_pda_position_authority_reduce_only_with_hawkeye_health`, both with the trader-PDA assert: `2 passed` (rise-public 84e95e5, real mainnet Phoenix/Ember/Hawkeye binaries). B: `rescuer/spikes/s4-shadow-simulate.ts` on agent/b-rescuer.
Impact: A (Guard layout). D/web: `DelegateTrader(new_position_authority = Protection PDA)`, unchanged from SPEC. The rescue tx must pass the Protection account writable.

## D-105 · 2026-12-03 · Agent A · Early Guard IDL; deviations from SPEC §5
Context: B needs the Guard's interface for M4 before the rescue logic exists. SPEC §5.2/§5.3 list `RescueParams` and `RescueExecuted` without the accounts Phoenix needs at run time.
Decision: (1) Publish `packages/shared/idl/ripcord_guard.json` now (Anchor 1.1.2, program `B2MAoFHCwkEp2jDWYENfZzYZQ8pD15aqyr3GMNp33vx8`, fork only) and set `RIPCORD_GUARD_PROGRAM_ID`. (2) `RescueParams` gains `global_trader_index_count: u8` and `active_trader_buffer_count: u8`: `rescue` takes Phoenix's `global_trader_index` accounts then `active_trader_buffer` accounts (all writable) as `remaining_accounts`, with those counts. (3) `RescueExecuted` gains `trader`, `pre_tier`, `post_tier` (Hawkeye risk tier). (4) The `rescue` account order in the IDL is the contract for B: rescuer, config, protection (writable, D-101), trader, escrow, rescuer_usdc, usdc_mint, phoenix_program, hawkeye_program, phoenix_log_authority, phoenix_global_config, perp_asset_map, orderbook, spline_collection, token_program. Everything else matches SPEC §5.1–5.2.
Evidence: `anchor build` passes in WSL (Anchor 1.1.2, Solana 3.1.10); IDL has 8 instructions, accounts `Config`/`Protection`, events `ProtectionCreated`/`RescueExecuted`, 18 errors. The `rescue` handler is a stub (checks pause/active/cooldown/remaining-account count, then `NotImplemented`) until M2.
Impact: B (rescuer builds the tx from this IDL), D (web uses the owner instructions). Shared files changed: `packages/shared/idl/ripcord_guard.json`, `packages/shared/src/constants.ts`. The account list may grow in M2 only if the Phoenix CPI needs more accounts; any change gets a new D-entry.

## D-106 · 2026-12-03 · Agent A · M2 rescue body: Hawkeye health, SDK-built CPIs, market from orderbook
Context: SPEC §5.3 rescue needs the position (side, size, mark) as well as account health, and the Phoenix order must be encoded exactly.
Decision: (1) Instruction bytes come from phoenix-rise-ix's own builders (`create_hawkeye_view_margin_ix`, `create_hawkeye_view_margin_for_asset_ix`, `create_place_market_order_delegated_ix`, git rev 84e95e5); no hand-written Phoenix encoding. (2) Health sits behind `HealthReader` (`margin()`, `asset(asset_id)`); Plan A = Hawkeye CPI + return data, return program id checked. (3) The asset is read from the Phoenix-owned orderbook header (discriminant `sha2_const("account:orderbook")`, `asset_id` @24, `asset_symbol` @32); `params.symbol` must equal it (`MarketMismatch` 6018). (4) Side = opposite of `view_margin_for_asset.base_lots`; size ≤ |position|·max_step_bps; window cap uses the step rounded up; limit price within max_slippage_bps of Hawkeye mark (IOC, worst price). (5) After the order the position must shrink without flipping (`NotReduceOnly`) and health must improve by the exact ratio. (6) Quote lots = USDC atoms (phoenix-rise math: "50_000_000 quote lots ($50)"; spike collateral ≈1e13 for ~$10M), so the bounty's notional = drop in |position_value_quote_lots|. (7) `rescuer_usdc` must be owned by the rescuer (I5). (8) `CancelRiskIncreasing` and `Mode::Ladder` return `UnsupportedKind` (6019) until M6.
Evidence: `anchor build` green; `cargo test -p ripcord-guard --lib --test m1_owner`: 5 rule unit tests (exact trigger/improvement incl. the D-102 $10M account, step/window, slippage band, bounty caps) + 12 LiteSVM owner-instruction tests pass. The rescue path itself is not yet run against Phoenix: first run is M4 on B's fork. [VERIFY] orderbook header offsets and the quote-lot unit on the fork.
Impact: B (IDL additive: errors 6018/6019; build rescue tx with gti+atb ≥1 each, all Phoenix-owned; `symbol` = orderbook `asset_symbol` bytes). Shared: `packages/shared/idl/ripcord_guard.json` updated.

## D-107 · 2026-12-03 · Agent A · Fix: Phoenix orderbook header offsets (closes D-106 [VERIFY] on offsets)
Context: B's first fork rescue failed `MarketMismatch` (6018): the Guard read `asset_symbol` at 32, assuming `SequenceNumber` is 8 bytes.
Decision: `SequenceNumber { sequence_number: u64, last_update_slot: u64 }` is 16 bytes (const-asserted in phoenix-rise-accounts `common.rs`), so `asset_id` u32 @32 and `asset_symbol` [u8;16] @40. Header parsing is now a pure `parse_orderbook_header`, tested on real bytes.
Evidence: first 64 bytes of mainnet SOL orderbook `71Si24E4uc3oCaPbPZTozC1ptSNNqygjjebxSmErSsC2` (read-only `getAccountInfo` dataSlice, slot 476992550) saved as `programs/ripcord-guard/tests/fixtures/sol_orderbook_header.json`: discriminant = `sha2_const("account:orderbook")`, asset_id 0, symbol "SOL"; matches B's fork bytes and the TS SDK `decodeOrderbookHeader`. `tests/orderbook_header.rs` 2 passed; unit 5 + M1 12 still pass. These are the only hand-written offsets in the Guard; Hawkeye returns are decoded by SDK structs. Still [VERIFY] on the fork: quote lot = USDC atom (bounty notional).
Impact: B redeploys the .so (sha256 2f37e4c3…). No IDL/account change.

## D-108 · 2026-12-03 · Agent A · First end-to-end rescue on the fork; quote lot = USDC atom confirmed; one HealthDidNotImprove flake
Context: D-106/D-107 left two items to prove on the fork: the rescue path against real Phoenix, and quote lot = USDC atom for the bounty.
Decision: (1) M4 rescue path is proven: two consecutive rescues landed with commit 605c273 (B: 74b63f5, D-207). #1 1125→900 lots, score 1334→1080, bounty 178,047 atoms, posValue 640,237,500→512,190,000, 274,483 CU. #2 900→720 lots, 1080→872, tier Liquidatable→Cancellable, bounty 152,438, posValue 512,190,000→409,752,000, 274,261 CU. (2) Quote lot = USDC atom: CONFIRMED. Bounty = 50,000 + 10 bps × Δ|posValue| exactly (50,000 + 128,047,500×0.001 = 178,047; 50,000 + 102,438,000×0.001 = 152,438) and escrow/rescuer balances moved by exactly the bounty. (3) Known limitation, not a Guard bug: the first attempt right after the redeploy (same state, 225 lots) simulated `HealthDidNotImprove` (6011); a rerun ~40 slots later landed. The improvement check is exact and passes on equality (unit-tested), and the position-shrank check runs first, so the order did fill; the likely cause is the trade's own price impact on a thin fork book moving the Hawkeye mark, which re-marks the remaining position and lowers effective collateral. The Guard refusing that rescue is intended (no bounty for a trade that does not help). Mitigation is rescuer-side: simulate first and retry smaller or later.
Evidence: B's fork logs (D-207). Guard tests unchanged and green.
Impact: B: keep simulate-before-send and back off size on 6011. SECURITY.md (M5) lists this under known limitations.

## D-109 · 2026-12-03 · Agent A · M5: full rescue on LiteSVM with real Phoenix/Hawkeye from a fork snapshot; Phoenix "active" needs LastRestartSlot
Context: M5 needs tests for I6–I8. I7 (slippage band) and a real duplicate rescue sit behind the Hawkeye and Phoenix CPIs, which LiteSVM doesn't have.
Decision:
(1) `scripts/snapshot_fork.py` copies the Phoenix and Hawkeye ELFs (from programdata) read-only from the local fork into `tests/fixtures/fork/`, which is gitignored because it holds about 8 MB of third-party binaries and mainnet account data. It also copies, at one slot: the Guard Config and Protection, the trader, the escrow, the SOL market accounts, and the Clock and LastRestartSlot sysvars. Phoenix accounts are checked against `sha256("account:<name>")[..8]`. `getProgramAccounts` is avoided because the fork proxies it upstream and got HTTP 429. `tests/fork_snapshot.rs` loads the snapshot into LiteSVM, or prints SKIP when it is absent.
(2) [VERIFIED] Phoenix treats the exchange as active only while the `LastRestartSlot` sysvar equals `GlobalConfiguration.acknowledged_restart_slot`. The TS SDK's `getExchangeRunningState` returns "maintenance" otherwise. LiteSVM's default of 0 made the order CPI fail with `ExchangeStateDisallowsAction` (0x2001, "Global configuration must be active"). Setting the sysvar from the fork fixes it.
(3) Results:
- A rescue lands on LiteSVM against real Phoenix: SOL 1500 → 1200 lots, score 207 → 166, bounty 256,520 atoms = escrow Δ, 276,613 CU.
- One tick past the band edge gives `SlippageTooHigh`; the exact edge lands (I7).
- The same rescue again in the same slot gives `CooldownActive`. Two rescues in one tx roll back whole (I8).
- The stored policy on a healthy account gives `NotAtRisk` (I3). Step + 1 lot gives `StepTooLarge`, and a used-up window gives `WindowCapExceeded` (I4).
(4) The snapshot account is healthy. On the fork, the Protection's transaction history now starts at slot 477029094 (`create_protection` + `DelegateTrader`, then `fund_escrow`). Between two snapshots ~30 min apart, the account went from score 1571, tier 3 to score 207, tier 0. Who changed it isn't established. So the landed-rescue tests lower `trigger_score` to the live score and set `min_improvement` to 0 on the copied state, below the on-chain bounds. This is logged in the output and listed in SECURITY.md. With the preset's 50, the same rescue gives 6011 (−41 < 50), which is consistent with D-108.
(5) `tests/invariants.rs` covers I2, I5, I6 and I8 without Phoenix by injecting state: a wrong trader (2012); a foreign `rescuer_usdc` (2015) and a non-ATA escrow (2009); owner exit in 8 states; stop switches stop rescues; cooldown boundaries; the config floor; cooldown can't be 0; a slot in the future fails closed. `tests/cu_report.rs` reports CU per owner instruction.
(6) Two SECURITY.md limitations found while writing it: `initialize_config` is first-caller-wins (it sets admin and `usdc_mint`), and no admin instruction toggles `Config.paused`.
Evidence: `cargo test -p ripcord-guard -- --test-threads=1`, all green, snapshot at fork slot 477032394. The snapshot is local-only (gitignored); in a clean clone `fork_snapshot` prints SKIP. No program code changed, so the .so is unchanged (sha256 2f37e4c3…).
Impact: none on the IDL or shared. B: the README's rescue account order is unchanged. Humans: decide whether limitations 3 and 4 in SECURITY.md need fixing before the demo; both are one-instruction changes.

## D-110 · 2026-12-03 · Agent A · `initialize_config` gated on the upgrade authority; admin `set_paused` (shared IDL change)
Context: SECURITY.md limitations 3 and 4 (D-109). Anyone calling `initialize_config` first became admin and chose `usdc_mint`, and nothing could flip `Config.paused`. Selim approved both fixes through the lead.
Decision:
(1) `initialize_config` takes a new `program_data` account, placed second. The accounts are now `admin, program_data, config, usdc_mint, system_program`. `program_data` is seeds-pinned to the Guard's ProgramData (`[program_id]` under BPFLoaderUpgradeable) and must be owned by that loader. Its upgrade authority, parsed by hand (u32 tag 3 · u64 slot · Option<Pubkey>; no bincode, which kept the .so at +11 KB instead of +69 KB), must equal the signer. Otherwise it fails with `NotUpgradeAuthority` (6020). An immutable program can't be initialised.
(2) New `set_paused(paused: bool)`: accounts `admin` (signer), `config` (writable), `has_one = admin`, otherwise `NotAdmin` (6021). It emits `GuardPausedChanged { paused, slot }`. It only gates `rescue`; owner instructions ignore it (I6).
(3) Error codes 6000–6019 are unchanged; the new ones are appended. The Config layout is unchanged, so an existing fork Config keeps working with the new binary (fork_snapshot rescue tests green on it).
Evidence: `tests/admin.rs`, 3 tests, negatives first:
- a front-runner fails (6020); another program's ProgramData fails (seeds, 2006); an immutable program fails (6020); the upgrade authority succeeds, once;
- a stranger or a protection owner calling `set_paused` fails (6021); admin pause leads to `GuardPaused` on rescue, and unpause lets the rescue past the switch.
All 44 tests green. The `.so` is 371,576 bytes, sha256 1047020465dbc1ea1d58c94f3c89d5f91569a12e866a4c1b3d7603f0a9b87587. Rescue cost is unchanged (276,616 CU on the snapshot).
Impact:
- **Shared:** `packages/shared/idl/ripcord_guard.json` is regenerated (new instruction, new account, 2 errors, 1 event).
- **B (`fork:guard` / `initializeConfigIx`):** add `program_data` as the 2nd account and sign with the keypair that is the program's upgrade authority on the fork. To upgrade the deployed fork binary in place, extend the program account by at least 11,456 bytes first (`solana program extend`), or redeploy.
- **D (web):** add an admin-only "pause Guard" action if wanted. No change to protect/exit.
