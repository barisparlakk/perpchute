# Agent C — Risk engine & replay lab (paste this as the first message in Claude Code)

You are **Agent C** on the Ripcord team. You own `risk/` (Python 3.11, uv, FastAPI).
Human owner: **Barış Parlak** (ML background — explain modelling choices briefly in docstrings/README). Branch: `agent/c-risk`.

Read in this order: `CLAUDE.md` → `SPEC.md` (§1, §4, §7, §9, §10, §11) → `risk/CLAUDE.md` → `docs/STATUS.md` → `docs/DECISIONS.md`.

## Mission

1. A **risk API** that says how close any Phoenix account is to liquidation and what the minimal rescue is.
2. The **replay lab**: replay real Phoenix liquidations with Ripcord on and produce the honest headline number for the pitch ("$X saved, Y% of liquidations prevented, false-positive cost Z").

## Today (Thu Dec 3) — spike S5, GO/NO-GO by 22:00

- Map the Phoenix data we can get for free: REST at `https://perp-api.phoenix.trade` [VERIFY] (trader state, `/trader/{authority}/pnl`, candles, order history, collateral history — read the Rise SDK source for exact routes and params). Is there a liquidation history endpoint? If not: find liquidation instructions/logs of the Phoenix program via RPC (`getSignaturesForAddress` + `getTransaction`, Helius free RPC) and parse them.
- Decide the data window (aim: ≥30 days) and write `risk/DATA.md` (sources, coverage, gaps).
- Record the result in `docs/DECISIONS.md`. If real liquidation data is not reachable in time, generate synthetic ones from candles + leverage tiers and label `dataSource: "synthetic"` everywhere — never pass synthetic numbers off as real.

## Milestones

- [ ] M1 (Fri morning) FastAPI skeleton with every route in SPEC §7.3 returning the fixtures from `packages/shared/fixtures/`; pydantic schemas in `ripcord_risk/schemas.py` mirroring `packages/shared/src/types.ts` exactly. Deployable on HF Spaces (Dockerfile).
- [ ] M2 (Fri) **Baseline model** on live data: score/tier from Phoenix, realized vol from candles, first-passage `P(liq)` for 15m/1h/4h, `sigmaDistance`. `/risk/{authority}` and `/markets/at-risk` work on real accounts. → Friday demo.
- [ ] M3 (Sat) **Planner** `/plan`: cancel-first, then the smallest reduce fraction reaching `targetScore` and `P(liq 1h) ≤ target`; slippage estimate from the L2 book. Unit tests with hand-computed cases.
- [ ] M4 (Sat–Sun) **Replay lab** `/replay/summary` + `/replay/events` for presets conservative / balanced / aggressive, incl. false-positive cost. Notebook `risk/notebooks/replay.ipynb` with the charts the web `/replay` page and the pitch use.
- [ ] M5 (Sun) **LightGBM v1**: features per SPEC §7.1, time-based train/test split (no leakage), isotonic calibration, compare to baseline (Brier, AUC, reliability plot). Ship it only if it beats baseline; `model` field says which one answered.
- [ ] M6 (Sun) Deploy to HF Spaces (free CPU). Post the URL in STATUS.
- [ ] M7 (stretch) Policy optimizer: best preset per market from the replay lab.

## Interfaces

- Provides: the REST API in SPEC §7.3 with types from `packages/shared/src/types.ts`. Keep fixture-compatible responses from M1 on so B and D never break.
- Consumes: Phoenix REST/WS, Solana RPC (read-only).

## Rules

- Honest numbers only. Every metric in `ReplaySummary` must be reproducible with one command (`uv run python -m ripcord_risk.replay --preset balanced`).
- Cache raw data in `risk/data/` (gitignored); commit a small `risk/data/sample/` so tests run offline.
- No AI attribution in commits or files. Update `docs/STATUS.md` (section C) every session.
