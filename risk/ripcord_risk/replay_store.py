"""Serves the replay lab results (`/replay/summary`, `/replay/events`) from the committed copies.

Source: `data/sample/replay/<preset>.json`, written by `ripcord_risk.replay` →
`ripcord_risk.replay_export` (real Phoenix liquidations, 2026-11-03 → 12-03; trader ids
pseudonymised). Override the folder with RIPCORD_REPLAY_DIR. No Phoenix call at request time.

ReplayEvent mapping (one per liquidation episode):
* `liquidationLossUsd`: equity at the trigger bar minus what the trader kept after the real
  liquidation (what PerpChute could act on); 0 when the trigger came too late.
* `rescueSteps`: ReduceOnly steps; `reduceFraction` = step bps of the CURRENT position (Guard),
  `limitPrice` = mark at the bar close moved by the assumed slippage, `sizeLots` in base lots.
* `usdSaved`: $ saved at the 4h horizon (can be negative, 0 when the horizon is past the data).
"""

from __future__ import annotations

import json
import os
from functools import lru_cache
from pathlib import Path

from .data.phoenix import RISK_DIR
from .engine import to_lots
from .schemas import ReplayEvent, ReplaySummary, RescueStep, TraderRef

DEFAULT_DIR = RISK_DIR / "data" / "sample" / "replay"
UNRESOLVED = "unresolved"


class ReplayMissing(FileNotFoundError):
    pass


def replay_dir() -> Path:
    return Path(os.environ.get("RIPCORD_REPLAY_DIR") or DEFAULT_DIR)


@lru_cache
def load(preset: str) -> dict:
    p = replay_dir() / f"{preset}.json"
    if not p.exists():
        raise ReplayMissing(f"no replay results at {p}; run ripcord_risk.replay + replay_export")
    return json.loads(p.read_text())


def still_open_12h_pct(d: dict) -> float:
    """% of all episodes prevented and never liquidated within the 12h replay horizon."""
    ev = d["events"]
    n = sum(1 for e in ev if e["prevented"] and e["reliquidated_at"] is None)
    return round(100 * n / len(ev), 2) if ev else 0.0


def summary(preset: str) -> ReplaySummary:
    d = load(preset)
    s = ReplaySummary.model_validate(d["summary"])
    if s.still_open_12h_pct is None:
        s = s.model_copy(update={"still_open_12h_pct": still_open_12h_pct(d)})
    return s


def data_source(preset: str) -> str:
    return load(preset)["summary"]["dataSource"]


def _event(e: dict, dec: dict[str, int], slip_bps: float, horizon: str) -> ReplayEvent:
    sign = -1 if e["side"] == "long" else 1  # reducing a long sells below mark
    steps = [
        RescueStep(
            kind="ReduceOnly",
            symbol=e["symbol"],
            size_lots=to_lots(s["size"], dec.get(e["symbol"])),
            reduce_fraction=s["step_bps"] / 10_000,
            limit_price=round(s["price"] * (1 + sign * slip_bps / 10_000), 6),
            expected_score_after=round(s["score_after"], 1),
            expected_slippage_bps=slip_bps,
        )
        for s in e["steps"]
    ]
    return ReplayEvent(
        trader=TraderRef(authority=e["authority"] or UNRESOLVED, pda_index=e["pda_index"],
                         subaccount_index=e["subaccount_index"]),
        symbol=e["symbol"],
        liquidated_at=e["liquidated_at"],
        liquidation_loss_usd=e["loss_after_trigger_usd"],
        would_trigger_at=e["trigger_at"],
        rescue_steps=steps,
        prevented=e["prevented"],
        usd_saved=e["saved"].get(horizon) or 0.0,
    )


@lru_cache
def events(preset: str) -> list[ReplayEvent]:
    d = load(preset)
    dec = d.get("meta", {}).get("lotDecimals", {})
    slip = float(d["extra"]["assumptions"]["slippageBps"])
    horizon = d["extra"]["assumptions"]["mainHorizon"]
    return [_event(e, dec, slip, horizon) for e in d["events"]]
