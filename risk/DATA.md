# risk/ data sources: spike S5

Status: **2026-12-03, routes mapped from SDK source; nothing has been run yet.** The agent sandbox
on the dev machine could not reach `perp-api.phoenix.trade` (TLS reset). WebFetch and the browser
pane failed the same way. Public mainnet RPC was blocked too. Each item below was read from the
Rise TS SDK source (`@ellipsis-labs/rise@0.12.1`, `src/api/**`), and none of them counts as
verified until `uv run python -m ripcord_risk.probe` runs green (rule 6).

To verify, run from a normal terminal:

```bash
cd risk && uv run python -m ripcord_risk.probe --authority <any Phoenix trader wallet> --scan-days 30
```

## What we need → where it comes from

| Need | Route (base `https://perp-api.phoenix.trade`) | Notes |
|---|---|---|
| Account health: tier, MM, effective collateral, per-position liq price | `GET /v1/view/trader/{traderPda}` → `TraderView` | Fields: `riskTier` (`safe/atRisk/cancellable/liquidatable/backstopLiquidatable/highRisk`), `riskState`, `maintenanceMargin`, `cancelMargin`, `initialMargin`, `effectiveCollateral`, `positions[].{positionSize, positionValue, entryPrice, liquidationPrice, unrealizedPnl, maintenanceMargin}`, `limitOrders`. Amounts are `TokenAmount {value, decimals, ui}`. |
| Trader PDA | derived locally | seeds `["trader", authority, [pdaIndex u8], [subaccountIndex u8]]`, program `EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih` (SDK `src/pdas.ts`, `src/core/constants.ts`). |
| Raw lots / ticks, open orders | `GET /v1/trader/state/{authority}?traderPdaIndex=` | `basePositionLots`, `entryPriceTicks`, limit orders with `reduceOnly`. Needed for `sizeLots` and the planner. |
| Prices / realized vol | `GET /v1/candles/{symbol}?timeframe=&startTime=&endTime=&limit=` (max 2500); `GET /v1/candles_v2/{symbol}` (cursor paging, `isFinal`) | Candles carry trade OHLC and `markOpen/High/Low/Close`. Unknowns: is `symbol` `SOL` or `SOL-PERP`, and are the time params in ms? |
| L2 book (slippage) | `GET /v1/view/orderbook/{symbol}` | |
| Funding | `GET /v1/funding/{symbol}/rates`, `/v1/funding/overview` | ML feature. |
| **Liquidation history, per user** | `GET /v1/users/{authority}/liquidation-history?pdaIndex&subaccountIndex&symbol&limit(≤100)&cursor` | Returns `kind` `market_order` / `backstop` / `adl`, plus `role`, `slot`, `timestamp`, `signature`, `symbol`, `side`, `size`, `price`, `positionClosed`, collateral changes. **Per user only: no global list.** |
| **Liquidation discovery, global** | `GET /v1/trades/{symbol}/fills?startTime&endTime&limit&cursor` → `{instructionType, transactionSignature, price, baseQty, quoteQty, timestamp}` | Our best candidate for a global feed: filter `instructionType` for the liquidation ix (`LiquidateViaMarketOrder` in program metadata). Rows carry no trader key, so resolving the liquidatee takes `getTransaction(signature)` over RPC, or matching against the per-user route. |
| Live liquidations / risk events | WebSocket channels `liquidations {symbol}`, `riskEvents {}`, `activeTraderState` (SDK `src/ws/subscriptionIdentity.ts`) | Forward-only. Useful for `/markets/at-risk` and for building our own history from now on. |
| Collateral / order history | `/v1/trader/{authority}/collateral-history-v2`, `/v1/trader/{authority}/order-history` | Replay context. |
| Trader enumeration for `/markets/at-risk` | none over REST | Options: liquidatees from the fills scan, the `activeTraderState` WS, or `getProgramAccounts` over RPC (Helius). For now a watchlist file at `risk/data/watchlist.json`. |

## Planned window and coverage

* Target window: 30 days back from the probe run. Coverage depends on how far back
  `/trades/{symbol}/fills` paginates. The probe reports `oldestFillTs` per market.
* Replay pipeline: fills scan → liquidation signatures → liquidatee (RPC `getTransaction` or
  per-user route) → per-user liquidation-history for exact size and price → mark candles around
  the event to replay the path with Ripcord on.
* Gap: we cannot see the full account (other positions, collateral) at each historical minute.
  The replay will reconstruct single-position margin from the liquidation price and candles, and
  DATA.md / `ReplaySummary` will say so.

## Fallback (SPEC §9 S5)

If liquidation history cannot be reached, we generate synthetic liquidations from **real** Phoenix
candles plus leverage tiers, labelled `dataSource: "synthetic"`. That fallback still needs candles
from the same host. If the host stays unreachable, no numbers get produced. We never fall back to
invented prices.

## Cache layout

* `risk/data/raw/*.json`: every raw response with path, params and `fetchedAt` (gitignored).
* `risk/data/probe_report.json`: the S5 probe output (gitignored).
* `risk/data/sample/`: small committed samples for offline tests. `trader_view_handmade.json` is
  **hand-made** in the SDK schema shape, not real data.
