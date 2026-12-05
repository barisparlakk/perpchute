"""M5: LightGBM v1 for P(liquidation within 1h), against the first-passage baseline (SPEC §7.1).

    uv run --extra ml --group analysis python -m ripcord_risk.models.lgbm     # train + evaluate

Dataset (what is real, what is not)
-----------------------------------
There is no history of account snapshots labelled "liquidated / not liquidated": the liquidation
set only has positives, and the snapshot logger started on 2026-12-05. So the dataset is built
from the **real 1-minute mark-price paths** of SOL, BTC and ETH (2026-11-03 → 12-03) with
**hypothetical positions**: every 10 minutes, for both sides, 4 liquidation distances
d = z·σ24h with z log-uniform in [0.05, 5]. The label is the event the baseline estimates:
the mark (bar low for a long, bar high for a short) touches the liquidation price within the
next 60 one-minute bars. Positions are isolated and the liquidation price is held fixed.

Features (only bars up to the decision time, no look-ahead)
-----------------------------------------------------------
d, z = d/σ24h, the baseline probability itself (so the model learns a correction), realized vol
over 5m / 1h / 24h (Parkinson on mark high/low; σ24h exactly as the API computes it, from 5m
bars), vol ratios, log-returns over 5/15/60 min signed towards the liquidation price, log volume
(1h), side, market, hour of day (UTC), weekend. SPEC §7.1 also lists funding, book depth near the
liquidation price and open-order margin: there is no free history for them, so they are left out.

Evaluation
----------
Time-based split with 1h purge gaps: train ≈ days 2–18, calibration ≈ days 19–23, test ≈ days
24–30. Isotonic calibration is fitted on the calibration slice, for LightGBM **and** for the
baseline, so the comparison isolates what the extra features add. Metrics on the test slice:
Brier, ROC AUC, log loss, and a reliability table. The model ships only if calibrated LightGBM
beats the deployed (raw) baseline and the calibrated baseline on both Brier and AUC.
"""

from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.stats import norm

from ..data.phoenix import RISK_DIR

LIQ_DIR = RISK_DIR / "data" / "liq"
OUT_JSON = RISK_DIR / "data" / "sample" / "m5_eval.json"
FIG = RISK_DIR / "notebooks" / "figures" / "m5_reliability.png"
SYMBOLS = ("SOL", "BTC", "ETH")
H_BARS = 60  # label horizon: 1h of 1m bars
STEP_BARS = 10
Z_PER_SIDE = 4
SEED = 7
FEATURES = ["d", "z", "p_base", "sig5m", "sig1h", "sig24h", "r_1h_24h", "r_5m_1h", "ret5",
            "ret15", "ret60", "logvol1h", "is_long", "market", "hour", "weekend"]
MIN_SIG = 1e-4


def _candles(sym: str) -> pd.DataFrame:
    f = next(LIQ_DIR.glob(f"candles_{sym}_1m_*.json"))
    df = pd.DataFrame(json.loads(f.read_text()))
    return df.sort_values("time").reset_index(drop=True)


def _parkinson_var(h: np.ndarray, lo: np.ndarray) -> np.ndarray:
    with np.errstate(divide="ignore", invalid="ignore"):
        x = np.log(h / lo)
    return np.where(np.isfinite(x), x * x, np.nan) / (4 * math.log(2))


def market_rows(sym: str, rng: np.random.Generator) -> pd.DataFrame:
    c = _candles(sym)
    t = c["time"].to_numpy(np.int64)
    hi, lo = c["markHigh"].to_numpy(float), c["markLow"].to_numpy(float)
    cl, vol = c["markClose"].to_numpy(float), c["volumeQuote"].fillna(0).to_numpy(float)
    n = len(c)
    pv1 = pd.Series(_parkinson_var(hi, lo))
    # σ per √hour from 1m bars over 5 and 60 bars
    sig5m = np.sqrt(pv1.rolling(5, min_periods=5).mean() * 60).to_numpy()
    sig1h = np.sqrt(pv1.rolling(60, min_periods=45).mean() * 60).to_numpy()
    # σ24h exactly like engine.fetch_sigma: Parkinson on the last 288 complete 5m bars
    b5 = t // 300_000
    g = pd.DataFrame({"b": b5, "h": hi, "l": lo}).groupby("b").agg(h=("h", "max"), l=("l", "min"))
    v5 = pd.Series(_parkinson_var(g["h"].to_numpy(), g["l"].to_numpy()), index=g.index)
    s24 = np.sqrt(v5.rolling(288, min_periods=200).mean() * 12)
    last_done = (t + 60_000) // 300_000 - 1
    sig24h = s24.reindex(last_done).to_numpy()
    lcl = np.log(cl)
    lv = pd.Series(np.log1p(vol)).rolling(60, min_periods=30).sum().to_numpy()
    # future extremes over the next H bars (bars i+1 .. i+H)
    fut_lo = pd.Series(lo[::-1]).rolling(H_BARS, min_periods=H_BARS).min().to_numpy()[::-1]
    fut_hi = pd.Series(hi[::-1]).rolling(H_BARS, min_periods=H_BARS).max().to_numpy()[::-1]
    idx = np.arange(24 * 60 + 60, n - H_BARS - 1, STEP_BARS)
    rows = []
    for side in ("long", "short"):
        s = 1.0 if side == "long" else -1.0
        for _ in range(Z_PER_SIDE):
            z = np.exp(rng.uniform(np.log(0.05), np.log(5.0), len(idx)))
            sg = np.maximum(sig24h[idx], MIN_SIG)
            d = z * sg
            liq = cl[idx] * np.exp(-s * d)
            hit = fut_lo[idx + 1] <= liq if side == "long" else fut_hi[idx + 1] >= liq
            # log-return over k bars, signed so that + means moving towards the liquidation price
            ret = {k: -s * (lcl[idx] - lcl[idx - k]) for k in (5, 15, 60)}
            rows.append(pd.DataFrame({
                "time": t[idx], "market": sym, "is_long": int(side == "long"), "d": d, "z": z,
                "p_base": 2 * norm.cdf(-z), "sig5m": sig5m[idx], "sig1h": sig1h[idx],
                "sig24h": sig24h[idx], "r_1h_24h": sig1h[idx] / sg, "r_5m_1h": sig5m[idx] / np.maximum(sig1h[idx], MIN_SIG),
                "ret5": ret[5], "ret15": ret[15], "ret60": ret[60], "logvol1h": lv[idx],
                "y": hit.astype(int),
            }))
    df = pd.concat(rows, ignore_index=True)
    ts = pd.to_datetime(df["time"], unit="ms", utc=True)
    df["hour"], df["weekend"] = ts.dt.hour, (ts.dt.dayofweek >= 5).astype(int)
    return df.dropna(subset=["sig24h", "sig1h", "sig5m"])


def dataset() -> pd.DataFrame:
    rng = np.random.default_rng(SEED)
    df = pd.concat([market_rows(s, rng) for s in SYMBOLS], ignore_index=True)
    df["market"] = df["market"].astype("category")
    return df


def split(df: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """Time split at 60% / 77% of the window, dropping 1h before each cut (label overlap)."""
    t0, t1 = df["time"].min(), df["time"].max()
    c1, c2 = t0 + 0.60 * (t1 - t0), t0 + 0.77 * (t1 - t0)
    gap = H_BARS * 60_000
    tr = df[df["time"] < c1 - gap]
    ca = df[(df["time"] >= c1) & (df["time"] < c2 - gap)]
    te = df[df["time"] >= c2]
    return tr, ca, te


def reliability(y: np.ndarray, p: np.ndarray, bins: int = 10) -> list[dict]:
    edges = np.quantile(p, np.linspace(0, 1, bins + 1))
    out = []
    for i in range(bins):
        m = (p >= edges[i]) & ((p <= edges[i + 1]) if i == bins - 1 else (p < edges[i + 1]))
        if m.sum():
            out.append({"pMean": float(p[m].mean()), "yRate": float(y[m].mean()), "n": int(m.sum())})
    return out


def evaluate() -> dict:
    import lightgbm as lgb
    from sklearn.isotonic import IsotonicRegression
    from sklearn.metrics import brier_score_loss, log_loss, roc_auc_score

    df = dataset()
    tr, ca, te = split(df)
    model = lgb.LGBMClassifier(n_estimators=400, learning_rate=0.03, num_leaves=31,
                               min_child_samples=200, subsample=0.8, subsample_freq=1,
                               colsample_bytree=0.8, reg_lambda=1.0, random_state=SEED,
                               verbose=-1)
    model.fit(tr[FEATURES], tr["y"])
    raw = {k: model.predict_proba(s[FEATURES])[:, 1] for k, s in (("ca", ca), ("te", te))}
    iso_m = IsotonicRegression(out_of_bounds="clip", y_min=0, y_max=1).fit(raw["ca"], ca["y"])
    iso_b = IsotonicRegression(out_of_bounds="clip", y_min=0, y_max=1).fit(ca["p_base"], ca["y"])
    y = te["y"].to_numpy()
    preds = {
        "baseline (deployed)": te["p_base"].to_numpy(),
        "baseline + isotonic": iso_b.predict(te["p_base"]),
        "lgbm raw": raw["te"],
        "lgbm + isotonic": iso_m.predict(raw["te"]),
    }

    def metrics(p, yy=y):
        pc = np.clip(p, 1e-6, 1 - 1e-6)
        return {"brier": float(brier_score_loss(yy, p)), "auc": float(roc_auc_score(yy, p)),
                "logloss": float(log_loss(yy, pc))}

    res = {k: metrics(p) for k, p in preds.items()}
    # near-liquidation slice: where the decision matters (baseline P between 5% and 95%)
    near = (te["p_base"] > 0.05) & (te["p_base"] < 0.95)
    res_near = {k: metrics(p[near.to_numpy()], y[near.to_numpy()]) for k, p in preds.items()}
    by_mkt = {}
    for m in SYMBOLS:
        mm = (te["market"] == m).to_numpy()
        by_mkt[m] = {k: metrics(preds[k][mm], y[mm]) for k in ("baseline (deployed)", "lgbm + isotonic")}
    # bootstrap (by day, to respect autocorrelation) for the Brier difference vs the deployed baseline
    day = (te["time"] // 86_400_000).to_numpy()
    days = np.unique(day)
    rng = np.random.default_rng(SEED)
    diffs = []
    for _ in range(300):
        pick = rng.choice(days, len(days), replace=True)
        ii = np.concatenate([np.flatnonzero(day == dd) for dd in pick])
        diffs.append(brier_score_loss(y[ii], preds["lgbm + isotonic"][ii])
                     - brier_score_loss(y[ii], preds["baseline (deployed)"][ii]))
    lgbm, base, base_cal = res["lgbm + isotonic"], res["baseline (deployed)"], res["baseline + isotonic"]
    ships = all(lgbm[k] < b[k] for b in (base, base_cal) for k in ("brier",)) and all(
        lgbm["auc"] > b["auc"] for b in (base, base_cal))
    imp = dict(sorted(zip(FEATURES, model.booster_.feature_importance("gain").tolist(), strict=True),
                      key=lambda kv: -kv[1]))
    out = {
        "data": "real 1m mark candles SOL/BTC/ETH 2026-11-03→12-03; hypothetical isolated positions",
        "rows": {"train": len(tr), "calib": len(ca), "test": len(te)},
        "positiveRate": {"train": float(tr["y"].mean()), "test": float(te["y"].mean())},
        "splitUtc": {k: [str(pd.to_datetime(s["time"].min(), unit="ms")),
                         str(pd.to_datetime(s["time"].max(), unit="ms"))]
                     for k, s in (("train", tr), ("calib", ca), ("test", te))},
        "test": res, "testNearLiq": res_near, "testByMarket": by_mkt,
        "brierDiffVsDeployed95": [float(np.percentile(diffs, 2.5)), float(np.percentile(diffs, 97.5))],
        "reliability": {k: reliability(y, p) for k, p in preds.items()},
        "featureGain": {k: round(v, 1) for k, v in imp.items()},
        "ships": bool(ships),
    }
    return out, preds, y


def plot(out: dict, path: Path = FIG) -> Path:
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    colors = {"baseline (deployed)": "#9c9c9c", "baseline + isotonic": "#f47230",
              "lgbm + isotonic": "#257de0"}
    fig, ax = plt.subplots(figsize=(6.5, 5))
    ax.plot([0, 1], [0, 1], color="#d9d9d9", linewidth=1, label="perfect calibration")
    for k, col in colors.items():
        r = out["reliability"][k]
        t = out["test"][k]
        ax.plot([b["pMean"] for b in r], [b["yRate"] for b in r], marker="o", markersize=5,
                linewidth=2, color=col, label=f"{k}: Brier {t['brier']:.4f}, AUC {t['auc']:.3f}")
    ax.set_xlabel("predicted P(liquidation within 1h)")
    ax.set_ylabel("observed rate (test days)")
    ax.set_xlim(0, 1)
    ax.set_ylim(0, 1)
    for s in ("top", "right"):
        ax.spines[s].set_visible(False)
    ax.grid(True, color="#ececec")
    ax.legend(frameon=False, fontsize=8, loc="upper left")
    ax.set_title("M5: reliability on held-out days (deciles)", loc="left", fontsize=11)
    sp = out["splitUtc"]["test"]
    fig.text(0.01, 0.01, f"Real 1m mark prices SOL/BTC/ETH; hypothetical isolated positions. Test "
             f"{sp[0][:10]} → {sp[1][:10]}, {out['rows']['test']:,} rows.", fontsize=7,
             color="#666666")
    fig.subplots_adjust(left=0.11, right=0.98, top=0.92, bottom=0.14)
    path.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(path, dpi=150, facecolor="white")
    plt.close(fig)
    return path


def main() -> None:
    out, _, _ = evaluate()
    OUT_JSON.write_text(json.dumps(out, indent=1))
    plot(out)
    print(json.dumps({k: out[k] for k in ("rows", "positiveRate", "test", "testNearLiq",
                                          "brierDiffVsDeployed95", "ships")}, indent=1))
    print("by market", json.dumps(out["testByMarket"], indent=1))
    print("gain", out["featureGain"])


if __name__ == "__main__":
    main()
