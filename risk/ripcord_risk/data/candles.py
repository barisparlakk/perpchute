"""Chunked, cached 1m candles for the replay window (≤2500 bars per call, verified D-005).

    uv run python -m ripcord_risk.data.candles --symbols SOL,BTC,ETH
"""

from __future__ import annotations

import argparse
import itertools
import json
import time
from pathlib import Path

from .liquidations import DEFAULT_SYMBOLS, LIQ_DIR, WINDOW_FROM, WINDOW_TO, day_ms
from .phoenix import PhoenixClient, PhoenixUnavailable

BAR_MS = 60_000
CHUNK_BARS = 2400
PAD_MS = 12 * 3600_000  # fixed 12h tail after the window end, for post-liquidation horizons


def cache_path(symbol: str, start: int, end: int, out_dir: Path = LIQ_DIR) -> Path:
    return out_dir / f"candles_{symbol}_1m_{start}_{end}.json"


def fetch_1m(symbol: str, start: int, end: int, client: PhoenixClient,
             out_dir: Path = LIQ_DIR) -> list[dict]:
    p = cache_path(symbol, start, end, out_dir)
    if p.exists():
        return json.loads(p.read_text())
    bars: dict[int, dict] = {}
    t = start
    while t < end:
        t2 = min(t + CHUNK_BARS * BAR_MS, end)
        for attempt in range(10):
            try:
                rows = client.candles(symbol, "1m", t, t2, 2500)
                break
            except PhoenixUnavailable as ex:
                print(f"{symbol} {t}: {str(ex)[-60:]} (retry {attempt + 1})")
                time.sleep(15)
        else:
            raise PhoenixUnavailable(f"{symbol} candles {t}–{t2} failed")
        for r in rows or []:
            bars[int(r["time"])] = r
        t = t2
        time.sleep(0.3)
    out = [bars[k] for k in sorted(bars)]
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(out))
    return out


def window() -> tuple[int, int]:
    """Replay window, 6h lead-in and a fixed 12h tail (constant, so the cache key is stable)."""
    start, end = day_ms(WINDOW_FROM), day_ms(WINDOW_TO)
    return start - 6 * 3600_000, end + PAD_MS


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--symbols", default=",".join(DEFAULT_SYMBOLS))
    a = ap.parse_args()
    c = PhoenixClient(cache=False, retries=8)
    s0, s1 = window()
    for sym in a.symbols.split(","):
        bars = fetch_1m(sym, s0, s1, c)
        gaps = sum(1 for x, y in itertools.pairwise(bars) if y["time"] - x["time"] > BAR_MS)
        print(f"{sym}: {len(bars)} 1m bars, {gaps} gaps, "
              f"{bars[0]['time'] if bars else None} → {bars[-1]['time'] if bars else None}")
