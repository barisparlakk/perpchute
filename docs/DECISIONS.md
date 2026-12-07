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
## D-011 · 2026-12-05 · Agent C · Replay sizes steps like the Guard; new headline numbers
Context: Issue #12 item 4 and B's D-210 finding. `replay.py` sized each step as a fraction of the **original** position, in continuous units. The Guard (`rules.rs` `max_step_lots`, `step_bps`, `apply_window`) does three things differently:
- it floors each step to whole base lots;
- it measures the step against the **current** position (rounded up, in bps);
- it caps the sum of step bps in a 216,000-slot (~24h) window at `maxTotalBps`.

The window and the cooldown live on the Protection. Its PDA is `["protection", owner, trader]` (`state.rs`), so there is one per trader account, and they carry over between that trader's episodes.
Decision: Replay now does all of this:
- whole lots (Phoenix `baseLotsDecimals`);
- step bps of the current position, at most `maxStepBps`, on a 5%-of-current grid plus the last window room;
- window sum at most `maxTotalBps`;
- window and 25-slot cooldown per trader account across episodes (time order, all markets);
- a step improving the score by less than `minImprovement` is rejected.

Three balanced 25% steps now leave 0.75³ = 42% of the position open (it was 25%). Tests: 47 pass, 7 of them new (hand cases for current-position sizing, window room, last room, min-improvement, window carry-over, lot flooring, and the API on the real files).
Result (2,771 episodes, 2026-11-03 → 12-03, 4h horizon, 10 bps slippage assumed). Command: `uv run python -m ripcord_risk.replay --preset <p>`.

| Preset (trigger) | Prevented, new | Prevented, old | Too late | $ saved | $ saved, 1% trimmed | Median per episode | Median kept (prevented) |
|---|---|---|---|---|---|---|---|
| Conservative 700 | **42.8%** (1,186) | 68.5% | 450 | $17.1k | $3.0k | ≈ $0 | 46.4% |
| Balanced 800 | **33.1%** (917) | 48.8% | 928 | $14.1k | −$0.3k | −$0.02 | 45.0% |
| Aggressive 900 | **14.3%** (396) | 16.2% | 1,886 | −$1.3k | −$0.3k | −$0.26 | 55.1% |
| D-009 proposal 500 | 61.2% (1,697) | 92.0% | 66 | $67.3k | $23.6k | +$0.05 | 43.9% |
| D-009 proposal 700 | 44.6% (1,236) | 70.4% | 450 | $18.6k | $2.9k | ≈ $0 | 43.5% |
| D-009 proposal 800 | 35.7% (989) | 50.8% | 928 | $1.9k | −$0.3k | ≈ $0 | 45.6% |

- Where the drop comes from (conservative), each fix applied on top of the previous one:
  - current-position sizing: 68.5% → 55.5%;
  - window carry-over: → 47.8%. 393, 275 and 75 episodes (conservative, balanced, aggressive) start with the window already partly used by the same trader's liquidation within 24h. Repeat liquidations are common.
  - whole lots: → 42.8%. 402, 266 and 59 episodes get no step at all because the position is too small for one lot at `maxStepBps`. Example: 3 SOL lots × 20% floors to 0.
- Check against B's code: the rescuer's real replay loader (`--mode replay --replay-file … --once`) on the conservative file accepts 5,841 of 5,841 steps, with 0 clamped and 0 rejected. Bounties total $2,754, the same as the replay. A Python mirror of B's gates also gives 100% for balanced (3,496 steps) and aggressive (1,421). On the old files it clamped 4,171, 2,041 and 98 steps.
- "$ saved" is still noise around zero, driven by a few whales. Pitch prevented % and the position kept, not $.

Files: `risk/data/sample/replay/<preset>.json` (committed: all episodes, fewer fields, lot decimals included) serves `/replay/*` and B's `--replay-file`. Trader ids there are `anon-<sha256 prefix>` **pseudonyms**, not anonymous: with exact times and sizes an episode can be linked back to public fills.
Impact: Pitch and submission: the 68.5% figure is replaced by **42.8%** (conservative, as defined today) and needs updating everywhere. B: replay mode now shows 0 clamps. D: `/replay` reads real numbers (`X-Ripcord-Source: replay-phoenix-rest`).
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


## D-209 · 2026-12-03 · Agent B · Rescuer reads the Guard IDL from packages/shared
- `rescuer/src/executor/guard.ts` and `rescuer/test/executor.test.ts` import `packages/shared/idl/ripcord_guard.json` (A's file, on main since 479ddd8). The local copy `rescuer/src/executor/ripcord_guard.idl.json` is deleted. Before deleting it, I checked that both files parse to the same JSON; only the line endings differ.
- The import is a relative path. `@ripcord/shared` exports only `.` and `./fixtures/*`, so this change does not touch shared.
- A new Guard IDL now reaches the rescuer through main alone. Tests: 26/26.

## D-210 · 2026-12-03 · Agent B · M7 `replay` mode: C's replayed liquidations → Guard gates → competing bots → events
`pnpm --filter @ripcord/rescuer start -- --mode replay [--replay-file risk/data/replay/<preset>.json] [--preset balanced] [--speed 600] [--seed 42] [--once]`

- **No chain, no keys, no sends.** At startup it runs the same `assertNoSigner` and send guard as shadow mode. Events have `mode:"replay"`, `signature:null`, `slot:null`, `protection:null`, and rescuer ids `replay:<bot>`, so they can never pass for a real address.
- **Input, best first:**
  1. C's results file (`ripcord_risk.replay` output) has, per step: time, price, score before/after, and size as a fraction of the original position. Base units become lots via Phoenix `/v1/view/exchange/markets` `baseLotsDecimals`, the same source as C's `engine.lot_decimals`. If that call fails, sizes stay in base units and the run logs it.
  2. The Risk API `GET /replay/events` returns `ReplayEvent[]`, which has no per-step score or time. The tick is set to `wouldTriggerAt`, `preScore` = trigger, later steps are 1 min apart and use the previous `expectedScoreAfter`. These ticks are flagged `approx`. When the API answers with `X-Ripcord-Source: fixture`, the run is labelled `risk-api-fixture` in the log and on `/health` ("every number is fake").
  3. **Today the API still serves fixtures and C's results are gitignored on C's machine, so the real 30-day run needs C's file. See STATUS "Needs".** The API also caps `limit` at 1000, below C's 2,771 episodes.
- **Guard gates (off-chain mirror of the fork executor + Guard rules), per trader account across its episodes:**
  - `preScore ≥ triggerScore`;
  - cooldown = `cooldownSlots × 400 ms`;
  - `step_bps` = fraction **of the current position**, rounded up, ≤ `maxStepBps`;
  - rolling window: the sum of `step_bps` within 216,000 slots ≤ `maxTotalBps`;
  - `pre − post ≥ minImprovement`.
  - A step that fails a gate is counted by reason, not emitted.
- **Bounty** = the on-chain formula `min(bountyBase + bountyBps·notional, bountyCap)`. Without a notional it uses C's `bounty_usd`, or 0 if that is missing too.
- **Tiers** use the score-only approximation from C's `engine.map_tier`: ≥1000 Liquidatable, ≥500 AtRisk, otherwise Safe. Replay has no margins to compute exact tiers.
- **Competing rescuers:** 3 simulated bots with latency, jitter and miss-rate profiles (`replay:sprinter`, `replay:steady`, `replay:lazy`) race for each accepted step. The race uses a seeded PRNG (mulberry32), so a run is reproducible for a given `--seed`. The fastest bot that does not miss wins the bounty; if every bot misses, the step is "unclaimed".
- **Outputs:**
  - `data/replay-events.jsonl` is separate from fork events and truncated each run.
  - SSE `/events` uses the same frames as fork.
  - `/stats` is the bot leaderboard. `EventStore.stats(mode)` counts replay *or* fork, never both.
  - `/health.replay` holds the source, input and report (accepted, rejected by reason, unclaimed, approx ticks, leaderboard with median latency).
  - `--speed` = historical ms per real ms, gaps capped at 2 s. The default is 600, so 30 days play in about an hour or less; `--once` runs with no waits and exits.
- **Finding for C:** `replay.py` caps `frac_of_original` at `maxStepBps` (and the total at `maxTotalBps`) **of the original position**. The Guard measures `step_bps` against the **current** position. So a second 25% step of a balanced rescue is 33% of what is left and is rejected with `max-step`. C's prevented % is therefore an upper bound on what the deployed Guard allows. Replay mode counts how many steps this affects once it runs on C's real file.
- **Evidence:**
  - Unit tests: 6 new, 32/32 in total (gates, conversions, bounty, race determinism, replay-only stats).
  - End to end on a 3-step sample in C's file format, with live Phoenix decimals:
    - SOL 12.5 → 1250 lots, BTC 0.05 → 500 lots;
    - 2 accepted, 1 rejected `max-step` (exactly the finding above);
    - events and leaderboard served.
  - API path against a local mock that sends the fixture header: the source is labelled `risk-api-fixture` on `/health`, `/stats` shows the leaderboard, and `/events` serves the replay events.
- **D-210 amendment 1 (same day, after review):**
  - **Clamp, don't drop.** Gates now match `ForkExecutor`: a step bigger than `maxStepBps` of the current position, or than the window room, is **clamped**, not rejected (`min(step, cap)` + `fitWindow`). Clamped steps are counted in `report.clamped`. Their `sizeLots` is floored, and their post score is a linear approximation, `pre − (pre − post) × scale`. `min_improvement` is checked on that approximation.
  - **Finding for C, corrected.** Verified in `replay.py` `rescue_step`: steps are fractions of the **original** size, with `room = maxTotalBps − done` of the original. The Guard counts `step_bps` against the **current** position. A second 25%-of-original step is therefore 33% of the current position, and the Guard clamps it to 25% of the current (≈ 18.75% of the original). Effect on C's prevented % is **unknown** until replay mode runs on C's file; the `clamped` count will show it. I no longer call it an upper bound.
  - **Events path.** The replay events path is fixed at `data/replay-events.jsonl`. It is never read from `RESCUER_EVENTS_PATH`, and replay refuses to start if it equals the fork/shadow path, so the per-run truncate can't touch fork history.
  - **In-memory cap.** It is 200,000 in replay mode, so `/stats` covers the whole run.
  - **API path re-run.** Notional is now computed from `sizeLots` / 10^decimals × `limitPrice`, so bounties are non-zero (400,000 atoms on the mock).
  - **Sample re-run:** 3 accepted, 1 clamped (SOL 1250 → 937 lots, post 653 approx).
  - **Not run yet:** C's real file, and the real Risk API (`uv` first install timed out here; not retried).

## D-211 · 2026-12-03 · Agent B · Rescuer sends CancelRiskIncreasing first (A's D-111), 1.4M CU for every rescue
**Pending A's PR #8.** The Guard side (kind 0, error 6022) is on `agent/a-guard`, not yet on main.
- **Shared IDL:** `packages/shared/idl/ripcord_guard.json` is taken from `origin/agent/a-guard` (7259175). Its only change is the new error 6022 `NothingToCancel`; no account or type changes. It is the same file A's PR #8 brings, so the merge has no conflict.
- **CU:** every `rescue` tx already carried `SetComputeUnitLimit(1_400_000)` (`ORDER_CU`, since D-205), for both kinds. D-111 measured 572k for a ReduceOnly with one resting order and 497k for a cancel.
- **Executor:**
  - **Encoding.** `kind: CancelRiskIncreasing` is enum 0, with `size_lots = 0`, `limit_price = 0` and the same accounts as ReduceOnly. No window fit, no price band.
  - **Step order (`stepsToTry`):** the plan's cancel steps first (C's `/plan` emits them when it sees same-side orders), then its reduce-only step.
  - **Probe when the plan has no cancel.** The local planner and the fork's Hawkeye health can't see resting orders. Rise 0.12.1 has no per-trader orderbook read; `HawkeyeAssetReturn` has no order fields. So the executor sends a **cancel first anyway** (`probeCancel`, default on). The Guard is the judge: `NothingToCancel` (6022) fails in simulation, so nothing lands, no cooldown starts and no bounty is paid. The executor then goes straight on to the reduce-only step in the same call.
  - **Memo.** A trader+market that answered `NothingToCancel` is not probed again for 30 s, so there are no repeat simulations each tick. Per D-111, a cancel is never retried.
- **After a landed cancel:** the cooldown is running, so the next tick skips. After the cooldown, a still-at-risk trader is probed again: `NothingToCancel`, then reduce-only.
- **Display:** Telegram and the demo print "cancelled risk-increasing SOL orders (position untouched)" for kind 0. The rescuer's `RESCUED` log carries `kind`.
- **Demo:** `seed-position --order-lots N [--order-offset 3]` rests a same-side order (a long gets a bid 3% under the mark) on **both** twins, so the twins stay identical. `pnpm demo` seeds 500 lots by default (`--order-lots 0` = none).
- **Tests:** 34/34. New tests cover: cancel encodes as 0 with size/price 0 and the same accounts; 6022 maps to `NothingToCancel`; step order, probe and memo; the Telegram cancel text.
- **Evidence:** `pnpm demo -- --fresh` (conservative, trigger 700) on a fresh fork, with A's `.so` checked before deploy (sha256 `0b29f803…1abe`, 387,528 bytes). Both twins: 100 USDC, long 1500 lots SOL, plus a resting bid of 500 lots 3% under the mark.
  - **Cancel.** At −5.5% the protected twin was Cancellable 710. The probe cancel **landed**: `RescueExecuted` with kind CancelRiskIncreasing, score 710 → 457, Cancellable → Safe, bounty 50,000 atoms, position untouched (1500 lots), 358,077 CU.
  - **Reduce after the cooldown.** At −7% the protected twin was back at Cancellable 708. The probe got `NothingToCancel` in simulation: nothing landed, and the log says "nothing to cancel; trying reduce-only". In the same call the reduce-only landed: 300 lots, 708 → 574, bounty 240,740 atoms, 277,050 CU.
  - **End state.** Protected AtRisk 574 with 1200 lots; unprotected Liquidatable 1214 with 1500 lots. Signatures are in `rescuer/data/demo-last.json`.
- **D-211 amendment 1 (after review):**
  - **Fall-through.** A cancel that does not land never blocks the reduce: any outcome other than `rescued` (refused, skipped, transport error) goes straight on to the reduce-only step (`runSteps`). Without this, a Guard without D-111 (main today, or a reused fork with an older `.so`) or a plan cancel on a market where the trader has no position would block every reduce.
  - **Memo.** Only deterministic refusals are memoed for 30 s: `NothingToCancel` (6022) and `UnsupportedKind` (6019). A transport failure probes again next tick.
  - **Wording.** "Never retried" means within the same call. The probe repeats after the 30 s memo, because new orders may have arrived.
  - **Tests.** Unit test of the loop and memo: 35/35.
  - **Not verified on chain:** the error an older `.so` really returns for kind 0. The fall-through doesn't depend on it.

## D-111 · 2026-12-03 · Agent A · `rescue` kind `CancelRiskIncreasing` (M6 stretch; IDL adds one error)
Context: SPEC §5.3 step 5 and the M6 stretch. Selim's GO came through the lead: cancel only orders that would increase the trader's risk; never place an order or touch funds.
Spike (real Phoenix and Hawkeye binaries on the D-109 LiteSVM snapshot; the trader's `position_authority` was swapped for a throwaway key to rest orders, since the snapshot has none and no owner key):
- **Signer.** Phoenix accepts a position authority as the plain `trader` signer of `PlaceLimitOrder` and `CancelUpTo`. The SDK has no delegated cancel variant, and none is needed.
- **Margin of a same-side order.** A same-side bid on a 1500-lot SOL long adds **maintenance** margin: 20,640,000 → 22,016,000 quote lots, score 207 → 220.
- **Margin of an opposite-side order.** An opposite-side ask adds no margin, even at 2000 lots (larger than the position).
- **Empty cancel.** `CancelUpTo` with no matching order **succeeds** as a no-op.
- **Unused builder.** `ForceCancelRiskIncreasing` exists only as a discriminant, with no builder. It isn't used.
Decision:
(1) `RescueParams.kind = CancelRiskIncreasing` (0) uses the same accounts and gates as ReduceOnly. Those are paused, active, mode Auto, cooldown, Phoenix index accounts, market symbol and I3 at-risk. Rescuers change only `kind`. `size_lots` and `limit_price` must be 0; otherwise `InvalidAmount`.
(2) The position must be non-zero in that market (flat → `NotAtRisk`, as in ReduceOnly). The Guard sends one CPI: Phoenix `CancelUpTo { side, None, None }` on the position's own side (Bid for a long, Ask for a short), signed by the Protection PDA (`health.rs::cancel_side`, built with phoenix-rise-ix `create_cancel_up_to_ix`). Orders on the other side reduce and are left alone. No order is placed.
(3) Post-checks:
- `base_lots` is unchanged (`NotReduceOnly`; a cancel trades nothing, I1).
- Maintenance margin **strictly** dropped, otherwise the new `NothingToCancel` (6022). Without this, a no-op cancel would start the cooldown, and anyone could keep blocking real rescues.
- The score is not worse (`improved(pre, post, 0)`).
(4) Bounty per SPEC step 9: `bounty_base`, capped by `bounty_cap` and the escrow (notional reduced = 0). Moving the owner's own escrow bounty is the same I5 path as ReduceOnly; the trader's Phoenix collateral is never touched. **Lead/Selim may veto:** if "never touch funds" means no bounty for cancels, set `bounty = 0` for this kind (one line).
(5) A cancel starts the cooldown (I8: `last_rescue_slot`, `rescues += 1`). It uses no window budget and adds 0 to `total_reduced_notional`. The `RescueExecuted` event has `kind = CancelRiskIncreasing` and `size_lots = 0`.
Evidence, negatives first:
- `invariants::i1_cancel_kind_cannot_carry_an_order`: size or price set fails with `InvalidAmount`; both unset passes the gates.
- `fork_snapshot::i3_cancel_on_a_healthy_account_is_refused`: `NotAtRisk`, the bid stays, the ledger is unchanged.
- `fork_snapshot::cancel_with_nothing_risk_increasing_is_refused`: no orders fails with `NothingToCancel`; an opposite-side order alone also fails with `NothingToCancel`; no bounty, no cooldown.
- `fork_snapshot::i1_cancel_removes_only_risk_increasing_orders_pays_and_cools_down`:
  - the bid is cancelled and MM returns to exactly the ask-only value (22,016,000 → 20,640,000);
  - the trader account is byte-identical to the ask-only state, which differs from the no-order state, so the oversized ask survived;
  - position, value and collateral are unchanged;
  - bounty 50,000 atoms, escrow Δ = rescuer Δ;
  - the window is unchanged; a same-slot retry fails with `CooldownActive`.
All 42 tests green. The `.so` is 387,528 bytes, sha256 `0b29f80330478628e442f86d4f6cad99a5990cb66c51f955afe491772f611abe`.
CU: a landed cancel is 495,282 Guard CU on the snapshot. The cancel CPI itself is 79,186. Most of the cost is the four Hawkeye views at about 78–86k each with resting orders, against about 13k with none (D-108). **Rescuers must send a cancel with a 1.4M CU limit** (not the ~400k used for ReduceOnly), or simulate first.
Not covered:
- **Short positions.** The side logic is symmetric but untested (the snapshot is long).
- **Oversized opposite-side orders.** An opposite-side order larger than the position (which would flip it) is not cancelled. Phoenix doesn't margin it either.
- **Other order types.** Stop-loss, conditional and TWAP orders are not cancelled.
- **Other markets.** Orders in other markets than the requested one are left alone; send one cancel per market.
Impact:
- **Shared:** `packages/shared/idl/ripcord_guard.json` adds error 6022 `NothingToCancel`. No account or type changes.
- **B:** to use it, send `rescue` with `kind: { cancelRiskIncreasing: {} }`, `sizeLots: 0` and `limitPrice: 0`, with the same accounts and a 1.4M CU limit. Planner hint: cancel first when the trader has same-side resting orders (SPEC §7.1).
- **D:** none.
Amendment (same day, after review):
- **Tests.** The positive test now rests **two** same-side bids at different prices and one oversized ask. One Guard cancel takes both bids (MM 22,979,200 → 20,640,000), and one bounty is paid. A **control** then cancels both sides directly in Phoenix, and the trader returns to its no-order bytes. That proves the ask was still resting after the Guard's cancel and that the byte witness isn't sticky.
- **CU depends on resting orders, not on the kind.** A `ReduceOnly` rescue with one resting order used **572,309 CU**; the 400k guidance would fail it. B: send **every** rescue with a 1.4M CU limit. ReduceOnly without orders is unchanged by the refactor (276,694, previously 276,616).
- **Opposite-side scope.** "Phoenix doesn't margin it" was measured only at 2000 lots against a 1500-lot long.
- **Binary size.** The `.so` grew by 15,952 bytes over D-110 (387,528). To upgrade in place on a fork, extend the program account by at least that much, or run `pnpm demo -- --fresh`.
- **Test count.** D-110's "44" was a miscount: the per-file counts summed to 38. Now 43: rules 5, admin 3, cu_report 1, fork_snapshot 9, invariants 11, m1_owner 12, orderbook_header 2.
- **Addendum (2026-12-04, Selim):** cancels keep the base bounty (`bounty_base`, capped). No code change.

## D-212 · 2026-12-04 · Agent B · `RescueEvent` contract matches what the rescuer emits (shared, backward compatible)
- **`packages/shared/src/types.ts`:** no field added, removed or retyped. The doc comments now say what each mode sets:
  - **fork:** protection, rescuer (base58), slot and signature are set.
  - **shadow:** all four are null, bounty is "0".
  - **replay:** protection, slot and signature are null; rescuer is `"replay:<bot>"` (a simulated bot id, not an address); `ts` is the historical step time.
  - **Cancels:** `kind: CancelRiskIncreasing` has `sizeLots: "0"`.
  - **Symbol:** the Phoenix market name as emitted ("SOL"; the rescuer's `WIRE_SUFFIX` is empty).
  - **SSE framing:** `id: <id>` + `data: <RescueEvent JSON>`, no event name.
- **`packages/shared/fixtures/rescue-events.json`:** now 4 events, all fake numbers as before:
  - fork ReduceOnly;
  - fork **CancelRiskIncreasing** (sizeLots "0", bounty 50,000 = base bounty, Selim's call);
  - shadow ReduceOnly;
  - **replay** ReduceOnly (rescuer `replay:steady`, nulls).
  - Symbols are changed from "SOL-PERP"/"BTC-PERP" to "SOL"/"BTC", as the rescuer emits them.
- **Web compatibility, checked on main (bba2532), not changed:**
  - `web/app/api/rescues/stream/route.ts` proxies `/events` byte for byte and loops the fixture as `event: rescue` frames.
  - `RescueTimeline.tsx` listens to both `onmessage` (our unnamed frames) and `rescue`.
  - Its `MODE` map has fork/shadow/replay; `kindText` handles CancelRiskIncreasing; slot and signature are null-safe; nothing reads a "-PERP" suffix.
  - **Cosmetic for D:** `shortAddr("replay:steady")` renders "repl…eady"; showing replay rescuer ids in full would read better.
  - Not type-checked: `web/` has no node_modules in this worktree. The type change is comments only.
- **Rescuer tests:** `core.test.ts` now expects 4 fixture events; fork stats count the reduce + cancel, and the replay bot shows only in `stats("replay")`. 35/35.

## D-213 · 2026-12-04 · Agent B · Shadow plans cancel-first from REST orders; no plan for a position below one max step
- **Resting orders from REST.** `RestHealthSource` (shadow / mainnet) now reads each subaccount's resting orders from Phoenix REST: `TraderStateSubaccountSnapshot.orders[].orders[]`. Stop-loss and conditional orders are dropped. They go to `TraderHealth.restingOrders`. Hawkeye (fork) leaves it `undefined` (unknown), so the fork keeps the D-211 probe.
- **Cancel-first plan.** `localPlan` puts a `CancelRiskIncreasing` step (sizeLots "0") before the reduce-only for every position with same-side, non-reduce-only resting orders (long → bids, short → asks). This is the rule of the Guard's D-111 cancel and of C's `_risk_increasing`. The plan's reason starts "cancel N risk-increasing order(s) on SOL, then if still at risk: …". Shadow still **simulates** the reduce-only step only: there is no simulated cancel "as the trader". The plan and log show the cancel.
- **Fix: tiny positions.** For a position where `floor(|pos| × max_step_bps / 10⁴)` is 0 lots (1–3 lots at 25%), the planner used to plan a 1-lot "100% close" the Guard can't execute. It now says "too small for one max-step rescue" (needed: false).
- **Logging.** The `would rescue` / `healthy` log lines carry `orders` and `riskIncreasingOrders` (REST source).
- **Live check, 4 Dec, public mainnet RPC, read-only, no keys:**
  - **Pass 1** (balanced, trigger 800, top 20): 20 real traders watched, 0 at risk. Nobody is near 800 today.
  - **Pass 2** (demo trigger override 150, top 20, before the tiny-position fix): 18 real at-risk plans, 15 simulated before/after. Example: BdHBxJjF…/6 WTIOIL short 4 lots, score 479.6 → 360.3. 3 watch errors were public-RPC "Connection rate limits exceeded".
    - This pass exposed the tiny-position plans: SHAZ/GOLD/PEARL 1-lot "close 100%".
  - **Pass 3** (override 150, top 40, after the fix): 40 traders, 22 plans, 22 simulations, 18 healthy, **0 resting orders across all 40**. So no live cancel step was seen.
  - **Order parsing therefore has a unit test only:** a Rise `TraderStateSubaccountSnapshot` with a bid, an ask, a reduce-only bid and a stop-loss bid yields 1 risk-increasing order and a [Cancel, ReduceOnly] plan. A probe of Phoenix public fills found no authorities to check orders on.
- **Tests:** 38/38.

## D-214 · 2026-12-04 · Agent B · Short positions verified on the fork: cancel takes asks, reduce-only buys back
- **`pnpm demo -- --side short`.** Twins are seeded short, each with a resting **ask** 3% above the mark (`seed-position --side short --order-lots`). The price then **rallies** (+1% steps, 0.5% near the trigger) instead of crashing, until the unprotected twin is Liquidatable. The default `--side long` is unchanged.
- **Evidence:** same fork as D-211 (Guard 0b29f803, reused), conservative preset (trigger 700), 100 USDC, short 1500 lots SOL.
  - **Cancel (`--order-lots 500`):**
    - At +5.5% the protected twin was Cancellable 763. The probe cancel landed: kind CancelRiskIncreasing, 762 → 498, Cancellable → Safe, bounty $0.05, position untouched (−1500).
    - It stayed below the trigger afterwards (657 at +6.5%), so no reduce was needed.
    - Unprotected ended Liquidatable 1056.
  - **Reduce-only (`--order-lots 0`):**
    - The probe got `NothingToCancel` (the "cancel did not land; trying reduce-only" line).
    - Three reduce-only buys landed: 300 lots (780 → 629), 240 (898 → 725) and 192 (725 → 581). Bounties $0.27 + $0.23 + $0.19.
    - The protected twin ended AtRisk 582 with −768 lots; unprotected ended Liquidatable 1258 with −1500. The limit is mark + band on the buy side, as in the executor.
- **Closes "short positions" in the D-111 / D-211 not-verified lists**, on the fork with real Phoenix + Hawkeye + Guard.

## D-112 · 2026-12-04 · Agent A · Protocol fee: a capped share of each bounty, paid to the admin's USDC ATA (M6; IDL changes)

**Context.** SPEC §5.1 already has `Config.protocol_fee_bps` ("field exists for the business model"). Until now it was stored but never charged, and not range-checked at init.

**Decision.**
1. **A share of the bounty, not an extra charge.** The escrow still pays `min(base + notional·bps, cap, escrow)` (I5 unchanged for the owner). Of that, the treasury gets `floor(bounty × protocol_fee_bps / 10000)` and the rescuer the rest. Rounding favours the rescuer.
2. **Cap: `MAX_PROTOCOL_FEE_BPS` = 2000 (20% of a bounty).** It is checked in the new admin-only `set_protocol_fee(bps)` (`has_one = admin`, emits `ProtocolFeeChanged`) and now in `initialize_config` too. It is a Config bound, not a policy bound, so `POLICY_BOUNDS` / `policy.ts` are unchanged.
3. **Treasury = ATA(`config.admin`, `config.usdc_mint`), pinned by derivation.** It is not stored, so the `Config` and `Protection` layouts are unchanged and accounts already on the fork still deserialize.
4. **The treasury is a trailing remaining account, present iff `protocol_fee_bps > 0`.** The named `rescue` account order (B's hand-encoded contract) is unchanged, so at fee 0 B's current transaction works as is. With a fee, a missing, wrong, read-only, wrong-mint or uncreated treasury gives `InvalidTreasury` (6024), so a rescuer can't keep the fee by leaving it out. At fee 0 an extra account gives `InvalidRemainingAccounts`. Above the cap: `ProtocolFeeTooHigh` (6023).
5. **Event.** `RescueExecuted.bounty` stays the escrow debit (identical to before at fee 0), and `protocol_fee: u64` is appended as the **last** field. B's `parseRescueExecuted` reads fields in order and ignores trailing bytes, so it keeps working. `Protection.total_bounty_paid` also counts the escrow debit.

**Evidence (LiteSVM, the real Phoenix and Hawkeye binaries on the fork snapshot):**
- **ReduceOnly, 300 lots.** At fee 0 the rescuer got 256,520 atoms. At 10%, the rescuer got 230,868 and the treasury 25,652. The escrow debit was 256,520 both times.
- **Cancel with an escrow of 19 atoms.** Bounty 19: rescuer 18, treasury 1 (floored).
- **Refusals.** Rescues refused for the treasury reasons above leave the position, escrow, rescuer balance and counters untouched.
- **Setter.** A stranger or a protection owner gets `NotAdmin`; 2001 gets `ProtocolFeeTooHigh`; 2000 and 0 succeed. Init at 2001 is refused.

**CU.** ReduceOnly: 277,002 at fee 0, 281,148 at 10% (+4k for the ATA derivation and second transfer). 1.4M stays the guidance. With a fee set, every rescue write-locks the single treasury account, which serialises rescues across traders within a slot; acceptable for the hackathon, and a per-trader fee vault would lift it.

**Impact.**
- **IDL (shared contract):** new `set_protocol_fee`, `ProtocolFeeChanged`, `RescueExecuted.protocol_fee`, and errors 6023–6024. Copied to `packages/shared/idl/`.
- **B:** if a fee is ever set, append ATA(admin, USDC) after the ATB accounts. Nothing to do at fee 0.
- **Binary:** the `.so` is 396,120 bytes (+8,592 over D-111). Extend the program account or use `--fresh`.

**Builder codes: not done, by the rule "only if Phoenix has the field".** phoenix-rise @84e95e5 has no builder or referral field on `PlaceMarketOrderDelegated` (its params are `market_order, trader_wallet, permission_account`). Builder fees come from the separate **Flight** program (`F1ightu9cujFYo34k9CabifLrJT8qzfDVM2Q7BqhJn2W`, `ix/src/flight/proxy_instruction.rs`), which wraps a Phoenix instruction in `proxy_instruction`. For a position-authority signer it moves the fee out of the trader's collateral via `AuthorizedTransferCollateral`. Wiring that would mean:
- the Guard CPIs Flight instead of Phoenix;
- a registered builder;
- a collateral charge to the trader on every rescue.

That is a design change, not a field, so it is out of scope for M6.

**I6, Phoenix half (same day).** `fork_snapshot::i6_owner_revokes_in_phoenix_then_rescue_fails`:
- **Revoke.** The owner sends Phoenix `DelegateTrader` → owner (built with phoenix-rise's `create_delegate_trader_ix`), with signature checks off for that one transaction. After it, `position_authority` (trader offset 120) is the owner, and the Protection is still active.
- **Effect.** Both rescue kinds then fail in the Phoenix CPI with `IncorrectAuthority`. The ledger and the position are untouched.
- **Control.** A stranger's `DelegateTrader` also fails with `IncorrectAuthority`, so sig-verify off does not bypass Phoenix's authority check. After the owner re-delegates to the PDA, the same rescue lands.

**Test count:** 51 (rules 6, admin 6, cu_report 1, fork_snapshot 13, invariants 11, m1_owner 12, orderbook_header 2).

## D-010 · 2026-12-05 · Agent D · Public name is PerpChute; code names stay Ripcord

**Decision (Selim, issue #12; recorded here so all four agents use the same name).** Everything people see says **PerpChute** ("a parachute for your perp"): the hackathon submission, pitch, video, the web app (header, `<title>`, Open Graph, copy, footer) and the top heading of the root README.

**Unchanged:** code names. The `ripcord-guard` program and its program ID, the IDL (`ripcord_guard.json`), the `@ripcord/*` packages, env names, HTTP headers such as `X-Ripcord-Source`, storage keys and the repo's internal names. Renaming them would need a Guard rebuild with a new program ID days before submission, and judges never see them.

**Why:** ripcord.com is taken and several companies already use "Ripcord"; perpchute.com was free (Selim now holds perpchute.com and three variants, paid personally) and the name keeps the parachute story.

**Web (agent/d-web):** visible "Ripcord" → "PerpChute"; "Ripcord pulled" → "PerpChute deployed" (matches B's demo screen and Telegram text); metadata with Open Graph/Twitter cards, `metadataBase` from `NEXT_PUBLIC_SITE_URL` (default `https://perpchute.com`), a generated OG image and an SVG icon. Internal values such as the `"ripcord"` delegation state stay.

**For the humans:** the root README heading is outside D's lane; rename it on `main`.

## D-012 · 2026-12-05 · Agent D · Phoenix access = invite flag OR an existing trader account

**Finding.** Phoenix `GET /v1/invite/check/{wallet}` (Rise `api.invite().checkWallet()`, schema `{ whitelisted, whitelisted_at, invite_code_used }`) answers `whitelisted: false` for wallets that **do** trade on Phoenix today: checked on two traders from the web's recently-active list, both with a live trader account on mainnet. So the flag alone can't decide whether a wallet "has no access".

**Decision.** `web/app/api/phoenix/access/[wallet]` returns:
- `access` if `whitelisted: true`, or if the wallet's Phoenix trader account (pda 0, subaccount 0) exists on mainnet;
- `no-invite` only if both are false;
- `unknown` on any error or timeout. The UI then keeps its normal flow and never says "no invite" because of an outage.

`/dashboard` and `/protect` show "This wallet doesn't have Phoenix access yet" (links: Phoenix, shadow mode) on `no-invite`, on mainnet only. Fork wallets are fresh keys and skip the check.

**For the humans (open item "the demo wallet needs a real Phoenix invite"):** the invite matters for *opening* an account (D-202: a fresh trader can't deposit without one), not for the web to read or preview an existing one. `whitelisted` on its own is not a reliable test of access.

## D-013 · 2026-12-05 · Agent C · M5: LightGBM does not beat the first-passage baseline, so the baseline stays; replay figures and the 12h caveat
**M5 (SPEC §7.1, time-boxed).** Command: `uv run --extra ml --group analysis python -m ripcord_risk.models.lgbm` (the results file is `risk/data/sample/m5_eval.json`).
- **Data.** There is no labelled history of account snapshots: the liquidation set has only positives, and the snapshot logger started on Dec 5. So the rows are **real 1-minute mark-price paths** for SOL, BTC and ETH (Nov 3 → Dec 3) with **hypothetical isolated positions**.
  - Every 10 minutes, for both sides, 4 liquidation distances d = z·σ24h with z log-uniform in [0.05, 5].
  - Label: the mark touches the liquidation price within 60 minutes. That is the event the baseline estimates.
  - 102k rows, 49% positive.
- **Features.** Only from past bars:
  - d, z, the baseline probability;
  - Parkinson vol over 5m, 1h and 24h, and their ratios;
  - log-returns over 5, 15 and 60 min, signed towards the liquidation price;
  - 1h volume, side, market, hour, weekend.

  Funding, book depth and open-order margin have no free history, so they are left out.
- **Split.** By time, with 1h purge gaps: train Nov 3–21 (61k rows), calibration Nov 21–26 (17k), test Nov 26 – Dec 3 (24k). Both LightGBM and the baseline get isotonic calibration on the calibration slice.
- **Result on the test days:**

  | Model | Brier | AUC | Log loss |
  |---|---|---|---|
  | Baseline 2Φ(−d/σ√T), as deployed | 0.1433 | 0.8754 | 0.4565 |
  | Baseline + isotonic | 0.1438 | 0.8751 | 0.4495 |
  | LightGBM + isotonic | 0.1424 | 0.8753 | 0.4455 |
  | LightGBM, uncalibrated | 0.1413 | 0.8757 | 0.4383 |

  The Brier gain against the deployed baseline is −0.6%, with a 95% day-bootstrap interval of [−0.0065, +0.0037], which includes 0. AUC is equal. The results are the same per market and on the near-liquidation slice (baseline P between 5% and 95%).
- **Decision: do not ship LightGBM.** The API keeps `model: "baseline"`.
- **Why that's the honest pitch line:** on real Phoenix price paths, the closed-form first-passage model is already as good as a gradient-boosted model with 16 features. It is also transparent, and it needs no training data for a new market.
  - Its error is on the cautious side: in the middle deciles it says 53% where 46% happen, so it warns a little early, which is the right way to be wrong for a rescue product.
  - A calibration fitted on one week did not transfer to the next (regime shift), so we don't add one.
  - Plot: `risk/notebooks/figures/m5_reliability.png`.
- **What would change this:** labels from the snapshot logger (real accounts with funding, cross-margin and order effects), which is where the baseline's assumptions break.

**Replay figures (M4).** `risk/notebooks/replay.ipynb` and three PNGs in `risk/notebooks/figures/` (outcomes per preset with the D-009 proposal hatched, position kept, warning time). They are rebuilt from the committed `risk/data/sample/replay/` files. $ saved is not shown.
- **New caveat, now in the figures:** "prevented" means not liquidated within **4h** of the trigger. Of those, 22%, 25% and 35% (conservative, balanced, aggressive) are liquidated 4–12h later, once the Guard's 75%-per-24h cap is used up.
- Still open after 12h: **33.2% / 24.9% / 9.3%** of all 2,771 episodes. The pitch should say "42.8% not liquidated within 4h (33.2% still open after 12h)" or use the 12h number.

## D-014 · 2026-12-06 · Agent C · `ReplaySummary.stillOpen12hPct` (optional, shared types); σ fallback fix; watchlist as a host secret
Requests from Agent E (landing page, barisparlakk/perpchute#25).
- **Shared contract change (backward compatible).** `packages/shared/src/types.ts` `ReplaySummary` gains `stillOpen12hPct?: number`: the % of **all** episodes that were prevented **and** are still open at the end of the 12h replay horizon (D-013). Conservative 33.24, balanced 24.94, aggressive 9.28.
  - `/replay/summary` computes it from the committed episodes, so no re-run is needed.
  - It is optional: fixtures and fixtures mode omit it (never `null`).
  - The web can replace the hard-coded `STILL_OPEN_12H_PCT = 33.2` with `summary.stillOpen12hPct`.
- **Bug fix: P(liq) 0.0 for every account.**
  - **Cause:** when the 5m candle fetch failed (e.g. Phoenix HTTP 429, which the snapshot logger and the at-risk scan can trigger together), σ was NaN. The baseline floored it at 1e-4 per √h, so every account got P(liq) ≈ 0, and the at-risk scanner cached that σ for 5 minutes.
  - **Evidence:** in the logger's data, 625 of 2,685 snapshots (23%) were affected, and 9 of 126 scans had every account at 0. The other zeros are real: accounts more than 6σ from liquidation.
  - **Now:** a failed fetch uses the last good σ for that market. Without one, it uses a per-market default, the p90 of the 30-day 24h σ: SOL 0.0098, BTC 0.0078, ETH 0.0095 per √h, and 0.02 for other markets. All of these err towards warning early. A fallback σ is cached for 30 s only. A test covers it.
- **Watchlist for a public host.** `/markets/at-risk` needs real trader addresses. Committing `data/watchlist.json` to a public Space repo would publish 1,421 liquidated wallets.
  - `load_watchlist` now reads `RIPCORD_WATCHLIST_REFS` first: a comma-separated list of `authority:pdaIndex:subaccountIndex`, meant to be set as a host **secret**.
  - `uv run python -m ripcord_risk.at_risk refs [n]` writes it to `risk/data/watchlist_refs.txt` (gitignored): 300 refs, 14.7 kB.
  - Whether production gets a watchlist at all is Barış's call. Without one, the route returns `[]` and the hero falls back to the replay.

## D-015 · 2026-12-07 · Agent C · Phoenix 429s: cached request-path reads, retry with Retry-After, stale answers instead of 503 (`RiskSnapshot.stale?`, `ageMs?`)
Issue barisparlakk/perpchute#35, P0 item 1. From Hugging Face, `perp-api.phoenix.trade` answers HTTP 429 now and then. Every `/risk` call opened a new client, re-fetched the trader view and 24h of 5m candles per market, slept 1 s + 2 s on a 429 and then returned 503, so the web sat on skeletons.
- **Shared contract change (backward compatible).** `packages/shared/src/types.ts` `RiskSnapshot` gains `stale?: boolean` and `ageMs?: number`. Both are **omitted** on a fresh answer (never `null`). When present, the answer uses data from before a failed Phoenix refresh: `ageMs` is the age of the trader view in ms.
  - The web does not have to read them: every other field is unchanged. It can use them for wording such as "Phoenix is rate-limiting us; showing data from N s ago".
- **Request path (`risk/ripcord_risk/live.py`).** One shared Phoenix client, no disk cache, and per-key TTL caches:
  - trader view 30 s, order book 10 s, σ 5 min, market meta 1 h (loaded in the background at startup);
  - when a refresh fails (429, 5xx, network), the last good value is served for up to 15 min and the snapshot is marked stale. A 404 (no Phoenix account) is never masked.
  - σ uses one quick try. On failure it is the cached σ, else the D-014 fallback (last good σ or the per-market p90 default); either marks the snapshot stale.
- **Retry (`PhoenixClient`).** At most 3 tries per read. A 429 waits `Retry-After` (delta-seconds) when given, else `0.4 s · 2^k` with 0.5–1.0 jitter, capped at 8 s. No retry starts more than 3 s after the first try, and there is no sleep after the last one. A 429 that survives every try raises `PhoenixRateLimited` (a `PhoenixUnavailable`).
- **Limits.**
  - A trader seen for the first time while Phoenix is rate-limiting still gets a 503: there is nothing to fall back on. Smoke test against the real API with the snapshot logger also running: first call 503 after 4.9 s, second 200 in 2.9 s, third 200 from cache in 3 ms. All are inside the web's 8 s timeout.
  - The at-risk scanner keeps its own client and caches; it does not share these.
  - Caches are per process (one uvicorn worker on HF).
- **Tests:** `risk/tests/test_live_cache.py` (httpx `MockTransport`, no network): cache hit, 429 retry with Retry-After, backoff inside the deadline, stale-on-failure, API 200 with `stale` instead of 503, unknown trader still 503, σ failure marks stale.

## D-016 · 2026-12-07 · Lead (for Agent C) · `/plan` and `/risk` on traders with many markets: book only when needed, parallel σ with a budget
Issue barisparlakk/perpchute#35, live check after #38. On the HF Space, `POST /plan` still timed out (40 s) or answered 503 (a 429 on an order book), so the shadow panel's plan card always showed the local estimate. Profiled against real Phoenix on `BJsb…V4Ax`: its sub 0 holds about 97 small positions, and both routes read σ for every market one after another (~0.2 s each). Failed reads were not remembered, so every call repeated them, and `/plan` also read every market's book with retries.
- **Order book only when a reduce step is planned** (score ≥ trigger), with one quick try (`live.orderbook_quick`). If it is still unavailable, the plan is priced at the mark and the reason says "slippage not modelled", instead of a 503. Book TTL is now 30 s (was 10 s).
- **σ for many markets** (`live.sigmas`): up to 6 reads in parallel. Anything not back within 4 s uses the D-014 fallback, marked stale, and keeps loading in the background. A failed σ read is not retried for 60 s.
- **Only markets with a non-zero position** are read (`engine.held_symbols`), in `/risk`, `/plan` and the at-risk scanner.
- **Measured against real Phoenix (local, no scanner):**

  | | before | after |
  |---|---|---|
  | `/risk` | 12–27 s | 1–8 s |
  | `/plan` after `/risk` | 5–14 s, or 503 | 0.01 s |
- **Tests:** 6 new tests in `risk/tests/test_live_cache.py` (no network):
  - the plan below the trigger reads no book;
  - a book 429 still answers, priced at the mark, with no retries;
  - the book is used and cached;
  - closed markets are not read;
  - a failed σ is not re-read on the next call;
  - a slow σ falls back within the budget.
