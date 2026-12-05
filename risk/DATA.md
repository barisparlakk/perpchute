# risk/ data sources: spike S5 (GO, D-005 / D-008)

Status: **verified against mainnet on 2026-12-03.** The probe (`uv run python -m ripcord_risk.probe --authority <wallet>`) is green on all 10 routes it calls. Every route marked ✅ was called from the dev Mac
and its response shape checked. The others are read from the Rise TS SDK source
(`@ellipsis-labs/rise@0.12.1`) and stay unverified. The connection to `perp-api.phoenix.trade` from
the dev network drops in bursts (TLS reset, refused, DNS failure for minutes at a time; see D-004),
so every client retries with backoff and the scans resume from a checkpoint.

## What we need → where it comes from

| Need | Route (base `https://perp-api.phoenix.trade`) | Verified facts |
|---|---|---|
| Account health | ✅ `GET /v1/view/trader/{traderPda}` → `TraderView` | `riskTier` (seen: `safe`), `riskState` (`healthy`), `maintenanceMargin`, `effectiveCollateral`, `initialMargin`, `cancelMargin`, `authority`, `traderPdaIndex`, `traderSubaccountIndex`, `positions[]`. `TokenAmount.value` is integer atoms, `ui = value / 10^decimals`. A long has `positionSize > 0`. `positionValue = \|size\| × mark`. Position `symbol` is bare (`BTC`). Anonymised sample: `data/sample/trader_view_mainnet_anon.json`. |
| Trader PDA | ✅ derived locally | seeds `["trader", authority, [pdaIndex u8], [subaccountIndex u8]]`, program `EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih`. A mainnet authority → PDA pair matches the trader view's own `authority` field. |
| Prices / realized vol | ✅ `GET /v1/candles/{symbol}?timeframe=&startTime=&endTime=&limit=` | Bare symbols (`SOL`). Times in unix ms. `1m`, `5m`, `1h` work. Max 2500 bars per call: a range with more bars returns HTTP 400, so chunk. Fields: `time, open, high, low, close, markOpen, markHigh, markLow, markClose, volume, volumeQuote, tradeCount`. 1h history ≥ 90 days. |
| L2 book | ✅ `GET /v1/view/orderbook/{symbol}` | `bids, asks, mid, slot, symbol`. |
| Markets | ✅ `GET /v1/view/exchange/markets`, `/v1/view/exchange/market/{symbol}`, `/v1/market/{symbol}/stats` | 115 markets (crypto, equities, FX, commodities). |
| **Liquidation events, global** | ✅ `GET /v1/trades/{symbol}/fills?startTime&endTime&limit&cursor` | Rows `{marketSymbol, baseQty, quoteQty, price, timestamp (ISO), transactionSignature, instructionType}`. Liquidations are `instructionType == "LiquidateViaMarketOrder"`. Newest-first, ≤1000 per page, cursor, history back to at least 2026-08-15. **No server-side instruction filter**, so we page through every fill (≈7–9 pages per market-day for SOL/BTC). `baseQty < 0` means the liquidated position was **long**. |
| **Who was liquidated** | ✅ Helius `getTransaction(signature)` → program log `Position side for trader [32 bytes] on asset N: Long\|Short` | The 32 bytes are the liquidated **trader PDA**. Then `GET /v1/view/trader/{pda}` gives `authority`. Checked on 1 event end-to-end. The resolve stage reports how often the log side agrees with the fill-sign side. |
| Liquidation history, per user | ✅ `GET /v1/users/{authority}/liquidation-history` | Joins to the fill by `signature`. `timestamp` is unix **seconds**. `side` `LONG/SHORT`, `size`, `price`, `positionClosed`, `liquidatee` (= trader PDA), `liquidator`. ≤100 per page. |
| Raw lots / ticks | ✅ `GET /v1/trader/state/{authority}` | Keys `authority, slot, slotIndex, snapshot, traderPdaIndex`. Not needed for `sizeLots` any more: lots = base × 10^`baseLotsDecimals` from the market config. |
| Funding | `GET /v1/funding/{symbol}/rates` (SDK only) | ML feature (M5). |
| Collateral / order history | ✅ `GET /v1/trader/{authority}/collateral-history-v2?limit=`, `/v1/trader/{authority}/order-history?limit=` | `limit` is **required** (HTTP 400 `missing field limit` without it). |
| Live events | WS `liquidations {symbol}`, `riskEvents`, `activeTraderState` (SDK only) | Forward-only. |

## Window and coverage

* **Fixed window: 2026-11-03 00:00 UTC → 2026-12-03 00:00 UTC (30 days)**, markets SOL, BTC, ETH
  (more later if time allows). The window is fixed so every number can be rebuilt exactly.
* Reproduce:

```bash
cd risk
uv run python -m ripcord_risk.data.liquidations scan      # fills → liquidation fills (resumable)
uv run python -m ripcord_risk.data.liquidations resolve   # needs RPC_URL_MAINNET in .env (Helius)
uv run python -m ripcord_risk.data.liquidations summary   # counts per market
uv run python -m ripcord_risk.at_risk build                # watchlist of real traders
```

* Counts for the window: see the D-008 entry in `docs/DECISIONS.md` (filled in from `summary`).

## Known gaps (said out loud in the pitch)

* We see the liquidation (time, market, side, size, fill price, trader) but **not the full account
  state before it**: other positions, collateral at each past minute. The replay uses the
  liquidation fill price as the stand-in for the liquidation price, replays the real mark-price
  path before it, and labels account-level numbers as reconstructed.
* Only `LiquidateViaMarketOrder` events. Backstop and ADL liquidations do not show up as market
  fills and are not counted.
* Trader views are current state, not historical. The watchlist uses them for "at risk now" only.

## Replay results (D-011)

```
cd risk
uv run python -m ripcord_risk.replay --preset conservative   # also balanced, aggressive → data/replay/
uv run python -m ripcord_risk.replay_export                  # → data/sample/replay/ (committed)
```

* Steps are sized like the Guard (`rules.rs`): step bps of the **current** position, at most
  `maxStepBps`; the bps of all steps in the 24h window add up to at most `maxTotalBps`. The window
  and the cooldown belong to the trader account and carry over between its episodes.
  A step that improves the score by less than `minImprovement` is rejected.
* `data/sample/replay/<preset>.json` keeps every episode, but with fewer fields. Trader authorities
  are replaced by `anon-<sha256 prefix>`, and PDAs and signatures are dropped. The API's
  `/replay/*` routes and the rescuer's `--replay-file` mode both read these files.

## Fallback (SPEC §9 S5)

Not needed for events. If the host becomes unreachable for good, the synthetic fallback (real
candles + leverage tiers, `dataSource: "synthetic"`) still needs candles from the same host. We
never fall back to invented prices.

## Cache layout (all gitignored except `sample/`)

* `risk/data/liq/{SYM}_{from}_{to}.fills.jsonl` holds the liquidation fills, and `.state.json` holds the scan checkpoint and instruction counts.
* `risk/data/liq/resolved_sigs.jsonl` maps signature → trader PDA, authority and log side; `trader_pdas.json` caches PDA → authority.
* `risk/data/watchlist.json` is the `/markets/at-risk` watchlist.
* `risk/data/raw/*.json` caches raw REST responses (probe), and `risk/data/probe_report.json` holds the S5 probe output.
* `risk/data/replay/<preset>.json` holds the full replay output (real authorities, gitignored).
* `risk/data/sample/` holds the committed test samples and `replay/` results. `trader_view_handmade.json` is **hand-made**. `trader_view_mainnet_anon.json` is **real** data with the identity removed.
