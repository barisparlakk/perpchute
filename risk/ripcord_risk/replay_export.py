"""Slim, committable copy of a replay result (data/replay/<preset>.json → data/sample/replay/).

    uv run python -m ripcord_risk.replay_export            # all presets, needs Phoenix for lots

`data/replay/` is gitignored (big, and it names real liquidated wallets). The sample keeps every
episode (2,771) with only the fields the API and the rescuer's `--replay-file` mode read (the
4h horizon only), with rounded floats. Trader authorities are replaced by `anon-<12 hex>` (salted sha256): stable, so the
rescuer can still group episodes per trader, and never a valid address. The trader PDA and the
liquidation signatures are dropped. Base-lot decimals (Phoenix /v1/view/exchange/markets) are
stored in `meta.lotDecimals`, so the API can serve `sizeLots` without calling Phoenix.
"""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

from .data.phoenix import RISK_DIR, PhoenixClient
from .engine import lot_decimals
from .replay import MAIN_HORIZON, OUT_DIR

SAMPLE_DIR = RISK_DIR / "data" / "sample" / "replay"
PRESET_NAMES = ("conservative", "balanced", "aggressive")
_SALT = "perpchute-replay-v1:"


def anon(authority: str | None) -> str | None:
    if not authority:
        return None
    return "anon-" + hashlib.sha256((_SALT + authority).encode()).hexdigest()[:12]


def _r(x: float | None, nd: int) -> float | None:
    return None if x is None else round(float(x), nd)


def slim_step(s: dict) -> dict:
    return {
        "t": s["t"],
        "price": _r(s["price"], 6),
        "frac_of_original": s["frac_of_original"],  # unrounded: rescuer divides by what is left
        "step_bps": s["step_bps"],  # of the CURRENT position, as the Guard counts it
        "size": _r(s["size"], 9),
        "bounty_usd": _r(s["bounty_usd"], 6),
        "score_before": _r(s["score_before"], 3),
        "score_after": _r(s["score_after"], 3),
    }


def slim_event(e: dict) -> dict:
    return {
        "symbol": e["symbol"],
        "side": e["side"],
        "authority": anon(e.get("authority")),
        "pda_index": e["pda_index"],
        "subaccount_index": e["subaccount_index"],
        "liquidated_at": e["liquidated_at"],
        "liq_price": _r(e["liq_price"], 6),
        "size": _r(e["size"], 9),
        "notional_usd": _r(e["notional_usd"], 2),
        "trigger_at": e["trigger_at"],
        "lead_min": _r(e["lead_min"], 2),
        "too_late": e["too_late"],
        "prevented": e["prevented"],
        "reliquidated_at": e["reliquidated_at"],
        "kept_fraction": _r(e["kept_fraction"], 4),
        "loss_after_trigger_usd": _r(e["loss_after_trigger_usd"], 2),
        "saved": {MAIN_HORIZON: _r(e["saved"].get(MAIN_HORIZON), 2)},
        "steps": [slim_step(s) for s in e["steps"]],
    }


def _with_still_open(summary: dict, pct: float) -> dict:
    """Insert stillOpen12hPct right after preventedPct (key order kept for small diffs)."""
    out: dict = {}
    for k, v in summary.items():
        out[k] = v
        if k == "preventedPct":
            out["stillOpen12hPct"] = pct
    out.setdefault("stillOpen12hPct", pct)
    return out


def export(preset: str, decimals: dict[str, int], src_dir: Path = OUT_DIR,
           out_dir: Path = SAMPLE_DIR) -> Path:
    full = json.loads((src_dir / f"{preset}.json").read_text())
    used = {e["symbol"] for e in full["events"]}
    decimals = {s: d for s, d in decimals.items() if s in used}
    events = [slim_event(e) for e in full["events"]]
    summary = dict(full["summary"])
    if "stillOpen12hPct" not in summary:  # D-014; the web reads these files as a fallback
        from .replay_store import still_open_12h_pct
        summary = _with_still_open(summary, still_open_12h_pct({"events": events}))
    out = {
        "summary": summary,
        "extra": full["extra"],
        "meta": {
            "generatedBy": "ripcord_risk.replay → ripcord_risk.replay_export",
            "traderIds": "anon-<sha256 prefix> pseudonyms, not addresses; PDAs dropped",
            "lotDecimals": decimals,
            "liquidationLossUsd": "equity at the trigger bar minus what the trader kept after "
                                  "the real liquidation; 0 when the trigger came too late",
        },
        "events": events,
    }
    out_dir.mkdir(parents=True, exist_ok=True)
    p = out_dir / f"{preset}.json"
    p.write_text(json.dumps(out, separators=(",", ":")))
    return p


def export_proposals(src_dir: Path = OUT_DIR, out_dir: Path = SAMPLE_DIR) -> Path | None:
    """D-009 what-if runs (`--name proposed-<preset>`): summary + extra only, no episodes."""
    out = {}
    for preset in PRESET_NAMES:
        f = src_dir / f"proposed-{preset}.json"
        if f.exists():
            d = json.loads(f.read_text())
            out[preset] = {"summary": d["summary"], "extra": d["extra"]}
    if not out:
        return None
    p = out_dir / "proposals.json"
    p.write_text(json.dumps(out, indent=1))
    return p


def main() -> None:
    ap = argparse.ArgumentParser(prog="ripcord_risk.replay_export")
    ap.add_argument("--preset", action="append", choices=PRESET_NAMES)
    a = ap.parse_args()
    dec = lot_decimals(PhoenixClient(cache=False, retries=8))
    for preset in a.preset or PRESET_NAMES:
        p = export(preset, dec)
        print(f"{p.relative_to(RISK_DIR)}: {p.stat().st_size / 1e6:.2f} MB")
    if (p := export_proposals()) is not None:
        print(f"{p.relative_to(RISK_DIR)}: {p.stat().st_size / 1e3:.0f} kB (D-009 proposals)")


if __name__ == "__main__":
    main()
