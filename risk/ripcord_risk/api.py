"""Ripcord risk API (SPEC §7.3).

Modes (env RIPCORD_RISK_MODE):
  live      (default) real Phoenix data; the fixture authority is still served from fixtures so
            agents B/D keep a stable test account. Upstream failure → 503, never fake numbers.
  fixtures  every route returns packages/shared/fixtures/* (fake numbers) — for offline dev.

Every response carries `X-Ripcord-Source: live | fixture | replay-<dataSource>` so a client can
never confuse fixture numbers with real ones. `/replay/*` serves the committed replay results
(data/sample/replay/, real liquidations, see replay_store.py) in live mode.

Run: uv run uvicorn ripcord_risk.api:app --port 8000
"""

from __future__ import annotations

import os
import time

from fastapi import FastAPI, HTTPException, Query, Response
from fastapi.middleware.cors import CORSMiddleware

from . import __version__, at_risk, fixtures, live, planner, replay_store
from .data.phoenix import PhoenixNotFound, PhoenixUnavailable
from .engine import live_snapshot
from .schemas import (
    Health,
    PlanRequest,
    PresetName,
    ReplayEvent,
    ReplaySummary,
    RescuePlan,
    RiskSnapshot,
)

app = FastAPI(title="PerpChute Risk API", version=__version__)
app.add_middleware(
    CORSMiddleware, allow_origins=["*"], allow_methods=["GET", "POST"], allow_headers=["*"],
    expose_headers=["X-Ripcord-Source", "X-Total-Count"],
)

SOURCE_HEADER = "X-Ripcord-Source"


@app.on_event("startup")
def _warm_at_risk() -> None:
    # Start the first /markets/at-risk scan in the background so the landing page is warm.
    if os.environ.get("RIPCORD_RISK_MODE", "live").lower() == "live":
        live.warm_up()  # market meta, so the first /risk does not pay for it
        at_risk.scanner().warm_up()


def mode() -> str:
    return os.environ.get("RIPCORD_RISK_MODE", "live").lower()


def _use_fixture(authority: str | None = None) -> bool:
    return mode() == "fixtures" or (authority is not None and authority == fixtures.fixture_authority())


def _model_version() -> str:
    return f"baseline-{__version__}"


@app.get("/health", response_model=Health)
def health() -> Health:
    return Health(ok=True, model_version=_model_version(), data_through=None)


@app.get(
    "/risk/{authority}",
    response_model=RiskSnapshot,
    response_model_by_alias=True,
)
def risk(
    authority: str,
    response: Response,
    pda_index: int = Query(0, ge=0, le=255),
    sub: int = Query(0, ge=0, le=255),
) -> RiskSnapshot:
    if _use_fixture(authority):
        response.headers[SOURCE_HEADER] = "fixture"
        return fixtures.risk_snapshot()
    try:
        snap = live_snapshot(authority, pda_index, sub)
    except PhoenixNotFound as e:
        raise HTTPException(404, f"no Phoenix trader account for this wallet/subaccount: {e}") from e
    except PhoenixUnavailable as e:
        raise HTTPException(503, f"Phoenix API unavailable: {e}") from e
    except ValueError as e:  # bad base58 etc.
        raise HTTPException(400, str(e)) from e
    response.headers[SOURCE_HEADER] = "live"
    return snap


@app.post("/plan", response_model=RescuePlan, response_model_by_alias=True)
def plan(req: PlanRequest, response: Response) -> RescuePlan:
    if _use_fixture(req.authority):
        response.headers[SOURCE_HEADER] = "fixture"
        p = fixtures.rescue_plan()
        return p.model_copy(update={"ts": int(time.time() * 1000)})
    policy = req.policy or planner.PRESETS[req.preset or "balanced"]
    try:
        p = planner.live_plan(req.authority, req.pda_index, req.sub, policy)
    except PhoenixNotFound as e:
        raise HTTPException(404, f"no Phoenix trader account for this wallet/subaccount: {e}") from e
    except PhoenixUnavailable as e:
        raise HTTPException(503, f"Phoenix API unavailable: {e}") from e
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    response.headers[SOURCE_HEADER] = "live"
    return p


# The pitch headline (42.8% of real liquidations prevented) is the conservative preset;
# a bare /replay/* request must return that number. Explicit ?preset= still wins.
REPLAY_DEFAULT_PRESET: PresetName = "conservative"


def _replay_source(preset: str) -> str:
    return f"replay-{replay_store.data_source(preset)}"


@app.get("/replay/summary", response_model=ReplaySummary, response_model_by_alias=True)
def replay_summary(
    response: Response, preset: PresetName = REPLAY_DEFAULT_PRESET
) -> ReplaySummary:
    if mode() == "fixtures":
        response.headers[SOURCE_HEADER] = "fixture"
        return fixtures.replay_summary().model_copy(update={"preset": preset})
    try:
        s = replay_store.summary(preset)
    except replay_store.ReplayMissing as e:
        raise HTTPException(503, str(e)) from e
    response.headers[SOURCE_HEADER] = _replay_source(preset)
    return s


@app.get("/replay/events", response_model=list[ReplayEvent], response_model_by_alias=True)
def replay_events(
    response: Response,
    preset: PresetName = REPLAY_DEFAULT_PRESET,
    limit: int = Query(100, ge=1, le=5000),
    offset: int = Query(0, ge=0),
) -> list[ReplayEvent]:
    """Every liquidation episode of the 30-day window (2,771), in liquidation-time order."""
    if mode() == "fixtures":
        response.headers[SOURCE_HEADER] = "fixture"
        return fixtures.replay_events()[:limit]
    try:
        evs = replay_store.events(preset)
    except replay_store.ReplayMissing as e:
        raise HTTPException(503, str(e)) from e
    response.headers[SOURCE_HEADER] = _replay_source(preset)
    response.headers["X-Total-Count"] = str(len(evs))
    return evs[offset : offset + limit]


@app.get("/markets/at-risk", response_model=list[RiskSnapshot], response_model_by_alias=True)
def markets_at_risk(response: Response, limit: int = Query(20, ge=1, le=100)) -> list[RiskSnapshot]:
    if mode() == "fixtures":
        response.headers[SOURCE_HEADER] = "fixture"
        return [fixtures.risk_snapshot()][:limit]
    # Watchlist of real traders (risk/data/watchlist.json, built from real liquidatees).
    # Empty list if no watchlist is deployed; never fixture numbers in live mode.
    response.headers[SOURCE_HEADER] = "live"
    return at_risk.scanner().get(limit)
