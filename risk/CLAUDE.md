# risk/ — Agent C only

Python 3.11, uv, FastAPI. Spec: SPEC §7. Prompt: `agents/C-risk.md`.

- Package `ripcord_risk/`: `schemas.py` (pydantic mirror of packages/shared/src/types.ts — camelCase JSON via alias generator), `data/` loaders, `models/` (baseline, lgbm), `planner.py`, `replay.py`, `api.py`.
- Run: `uv run uvicorn ripcord_risk.api:app --port 8000`. Tests: `uv run pytest`.
- Time-based splits only. No look-ahead in features. Calibrate probabilities.
- Raw data cache in `risk/data/` (gitignored); small `risk/data/sample/` committed so tests run offline.
- Every pitch number must be reproducible with one command and say whether data is real or synthetic.
