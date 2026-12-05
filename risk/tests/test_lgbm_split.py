"""M5 split: time-ordered, with a 1h purge before each cut (no label overlap). Offline, no data."""

import numpy as np
import pandas as pd

from ripcord_risk.models.lgbm import H_BARS, reliability, split


def test_split_is_time_ordered_with_purge_gap():
    t = np.arange(0, 30 * 86_400_000, 600_000)
    tr, ca, te = split(pd.DataFrame({"time": t, "y": 0}))
    gap = H_BARS * 60_000
    assert tr["time"].max() + gap <= ca["time"].min()
    assert ca["time"].max() + gap <= te["time"].min()
    assert len(tr) > len(te) > 0 and len(ca) > 0


def test_reliability_bins_cover_all_rows():
    rng = np.random.default_rng(0)
    p = rng.uniform(size=1000)
    y = (rng.uniform(size=1000) < p).astype(int)
    r = reliability(y, p)
    assert sum(b["n"] for b in r) == 1000
    assert abs(r[-1]["yRate"] - r[-1]["pMean"]) < 0.1
