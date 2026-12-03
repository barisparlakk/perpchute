"""Forward snapshot logger: RiskSnapshot of every watched account with open positions, every N
minutes, appended to risk/data/snapshots/YYYY-MM-DD.jsonl (gitignored).

Why: the liquidation set only has accounts that *were* liquidated. Real false positives (score
crossed the trigger, then recovered without liquidation) and M5 training labels need forward
observations of accounts that did and did not get liquidated. This cannot be backfilled.

    nohup uv run python -u -m ripcord_risk.snapshot_logger --every-min 5 > data/snapshots.log &
"""

from __future__ import annotations

import argparse
import time
from datetime import UTC, datetime

from .at_risk import AtRiskScanner, load_watchlist
from .data.phoenix import RISK_DIR

OUT_DIR = RISK_DIR / "data" / "snapshots"


def run_once(scanner: AtRiskScanner) -> int:
    watch = load_watchlist()
    snaps = scanner.scan(watch)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    day = datetime.now(UTC).strftime("%Y-%m-%d")
    with (OUT_DIR / f"{day}.jsonl").open("a") as f:
        for s in snaps:
            f.write(s.model_dump_json(by_alias=True) + "\n")
    return len(snaps)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--every-min", type=float, default=5.0)
    ap.add_argument("--max-hours", type=float, default=96.0)
    a = ap.parse_args()
    scanner = AtRiskScanner()
    deadline = time.time() + a.max_hours * 3600
    while time.time() < deadline:
        t0 = time.time()
        try:
            n = run_once(scanner)
            print(f"{datetime.now(UTC).isoformat(timespec='seconds')} {n} accounts with positions "
                  f"({time.time() - t0:.0f}s)", flush=True)
        except Exception as ex:  # noqa: BLE001 — keep logging through outages
            print(f"{datetime.now(UTC).isoformat(timespec='seconds')} error: {str(ex)[-120:]}",
                  flush=True)
        time.sleep(max(5.0, a.every_min * 60 - (time.time() - t0)))


if __name__ == "__main__":
    main()
