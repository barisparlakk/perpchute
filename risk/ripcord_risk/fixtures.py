"""Shared fixtures from packages/shared/fixtures/ (ALL NUMBERS FAKE — never show in demo/pitch).

Served when RIPCORD_RISK_MODE=fixtures, or for the fixture authority in any mode, so agents B and D
can build against a stable API before live data works. Every fixture response carries the HTTP
header `X-Ripcord-Source: fixture`.
"""

from __future__ import annotations

import json
import os
from functools import lru_cache
from pathlib import Path

from .schemas import ReplayEvent, ReplaySummary, RescuePlan, RiskSnapshot

REPO_ROOT = Path(__file__).resolve().parents[2]
# In the Docker image the fixtures are copied next to the package (see Dockerfile).
_CANDIDATES = [
    Path(os.environ["RIPCORD_FIXTURES_DIR"]) if os.environ.get("RIPCORD_FIXTURES_DIR") else None,
    REPO_ROOT / "packages" / "shared" / "fixtures",
    Path(__file__).resolve().parents[1] / "fixtures",
]


def fixtures_dir() -> Path:
    for p in _CANDIDATES:
        if p is not None and (p / "risk-snapshot.json").exists():
            return p
    raise FileNotFoundError("shared fixtures not found; set RIPCORD_FIXTURES_DIR")


def _load(name: str):
    return json.loads((fixtures_dir() / name).read_text())


@lru_cache
def risk_snapshot() -> RiskSnapshot:
    return RiskSnapshot.model_validate(_load("risk-snapshot.json"))


@lru_cache
def rescue_plan() -> RescuePlan:
    return RescuePlan.model_validate(_load("rescue-plan.json"))


@lru_cache
def replay_summary() -> ReplaySummary:
    return ReplaySummary.model_validate(_load("replay-summary.json"))


def fixture_authority() -> str:
    return risk_snapshot().trader.authority


def replay_events() -> list[ReplayEvent]:
    """No shared fixture exists for ReplayEvent; derive one from the plan fixture (fake numbers)."""
    snap = risk_snapshot()
    plan = rescue_plan()
    return [
        ReplayEvent(
            trader=snap.trader,
            symbol="SOL-PERP",
            liquidated_at=snap.ts + 3_600_000,
            liquidation_loss_usd=1240.5,
            would_trigger_at=snap.ts,
            rescue_steps=plan.steps,
            prevented=True,
            usd_saved=1015.3,
        )
    ]
