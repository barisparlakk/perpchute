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
