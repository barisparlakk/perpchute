# ripcord-risk

Risk engine and replay lab for Ripcord (SPEC §7). Python 3.11, uv, FastAPI.

```bash
cd risk
uv sync
uv run pytest
uv run uvicorn ripcord_risk.api:app --port 8000                          # live mode
RIPCORD_RISK_MODE=fixtures uv run uvicorn ripcord_risk.api:app --port 8000  # offline, fake numbers
uv run python -m ripcord_risk.probe --authority <wallet> --scan-days 30   # spike S5 data probe
```

## Routes (SPEC §7.3)

| Route | Status |
|---|---|
| `GET /health` | live |
| `GET /risk/{authority}?pda_index=0&sub=0` | **live** baseline on Phoenix data (503 if Phoenix is unreachable). The fixture authority always gets the fixture. |
| `POST /plan` | fixture authority only (M3) |
| `GET /replay/summary`, `GET /replay/events` | fixture (M4). Fixture is labelled `dataSource: "synthetic"`. |
| `GET /markets/at-risk` | `[]` live (watchlist lands in M2), fixture in fixtures mode |

Every response has `X-Ripcord-Source: live | fixture`, so a client can always tell fixture numbers
(all fake) from real ones.

## Model: baseline (shipped first)

`P(liq within T) = 2·Φ(−d / (σ√T))`, where `d = |ln(liq/mark)|` and σ is realized vol per √hour from
5-minute mark candles (Parkinson high/low estimator). This is the reflection principle for a
driftless log-price random walk. Account risk comes from the riskiest position, and `sigmaDistance`
is `d/σ`. Score is `MM / effective collateral × 1000`. The tier is Phoenix's own `riskTier`.
Known biases (fat tails, a liquidation price that moves over time, missed wicks) are documented in
`ripcord_risk/models/baseline.py`. The LightGBM model (M5) has to beat this baseline on Brier score
and AUC before it ships.

## Data

See [DATA.md](DATA.md). The raw cache lives in `data/raw/` (gitignored). `data/sample/` holds the
committed offline samples.

## Deploy (Hugging Face Spaces, Docker, free CPU)

Build from the repo root: `docker build -f risk/Dockerfile -t ripcord-risk .`. The container
listens on `$PORT`, which defaults to 7860. If you change dependencies, regenerate
`requirements.txt` with
`uv export --frozen --no-dev --no-emit-project --no-hashes -o requirements.txt`.
