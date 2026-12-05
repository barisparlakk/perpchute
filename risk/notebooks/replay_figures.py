"""Pitch figures for the replay lab (D-011). Used by notebooks/replay.ipynb; also runnable:

    cd risk && uv run --group analysis python notebooks/replay_figures.py   # → notebooks/figures/

Input: the committed results in data/sample/replay/ (all 2,771 real Phoenix liquidation episodes,
2026-11-03 → 12-03, SOL/BTC/ETH; Guard-accurate replay; 10 bps slippage assumed). "$ saved" is not
plotted: it is noise around zero, driven by a few large positions (see D-011).
"""

from __future__ import annotations

import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402

RISK = Path(__file__).resolve().parents[1]
SAMPLE = RISK / "data" / "sample" / "replay"
OUT = RISK / "notebooks" / "figures"
PRESETS = [("conservative", 700), ("balanced", 800), ("aggressive", 900)]
PROPOSED = {"conservative": 500, "balanced": 700, "aggressive": 800}  # D-009, not adopted

# Reference palette (dataviz skill): categorical order blue, orange, aqua; neutral grays.
BLUE, ORANGE, AQUA = "#257de0", "#f47230", "#00b894"
GRAY, LIGHT, TEXT, TEXT2, GRID = "#9c9c9c", "#d9d9d9", "#191919", "#666666", "#ececec"
FOOT = ("Real Phoenix liquidations, 2026-11-03 → 12-03 (SOL, BTC, ETH), 2,771 episodes. "
        "Replay with the Guard's step limits; 10 bps slippage assumed; 1-minute mark candles.")

plt.rcParams.update({
    "font.size": 10, "axes.edgecolor": GRAY, "axes.labelcolor": TEXT2, "xtick.color": TEXT2,
    "ytick.color": TEXT2, "axes.spines.top": False, "axes.spines.right": False,
    "figure.facecolor": "white", "axes.facecolor": "white", "savefig.facecolor": "white",
})


def load(preset: str) -> dict:
    return json.loads((SAMPLE / f"{preset}.json").read_text())


def outcomes(d: dict) -> dict[str, int]:
    """Every episode falls in exactly one bucket."""
    c = {"prevented": 0, "rescued, still liquidated": 0, "no step allowed": 0, "too late": 0}
    for e in d["events"]:
        if e["too_late"]:
            c["too late"] += 1
        elif not e["steps"]:
            c["no step allowed"] += 1
        elif e["prevented"]:
            c["prevented"] += 1
        else:
            c["rescued, still liquidated"] += 1
    return c


def outcomes_from_summary(s: dict, x: dict) -> dict[str, int]:
    n, prev, trig, late = (s["liquidationsInWindow"], s["liquidationsPrevented"], x["triggered"],
                           x["tooLate"])
    return {"prevented": prev, "rescued, still liquidated": trig - prev,
            "no step allowed": n - late - trig, "too late": late}


def held_12h(d: dict) -> float:
    """Share of all episodes prevented and never liquidated within the 12h replay horizon."""
    ev = d["events"]
    return sum(1 for e in ev if e["prevented"] and e["reliquidated_at"] is None) / len(ev)


def _foot(fig, extra: str = "") -> None:
    fig.text(0.01, 0.01, FOOT + (" " + extra if extra else ""), fontsize=7, color=TEXT2,
             ha="left", va="bottom", wrap=True)


def fig_outcomes(path: Path) -> Path:
    rows = []
    for p, trig in PRESETS:
        rows.append((f"{p.capitalize()} (trigger {trig})", outcomes(load(p)), False))
    prop = json.loads((SAMPLE / "proposals.json").read_text())
    for p, _ in PRESETS:
        if p in prop:
            rows.append((f"Proposal: trigger {PROPOSED[p]}",
                         outcomes_from_summary(prop[p]["summary"], prop[p]["extra"]), True))
    colors = {"prevented": BLUE, "rescued, still liquidated": ORANGE,
              "no step allowed": GRAY, "too late": LIGHT}
    fig, ax = plt.subplots(figsize=(9, 4.6))
    y = np.array([0, 1, 2, 3.6, 4.6, 5.6][: len(rows)])
    for yi, (label, c, proposal) in zip(y, rows, strict=True):
        n = sum(c.values())
        left = 0.0
        for k, v in c.items():
            w = 100 * v / n
            ax.barh(yi, w, left=left, height=0.62, color=colors[k], edgecolor="white",
                    linewidth=2, hatch="////" if proposal and k == "prevented" else None,
                    label=k if yi == y[0] else None)
            if k == "prevented":
                ax.text(left + 1.2, yi, f"{w:.1f}%", va="center", ha="left", color="white",
                        fontsize=10, fontweight="bold",
                        bbox={"facecolor": BLUE, "edgecolor": "none", "pad": 1.5})
            left += w
    ax.set_yticks(y, [r[0] for r in rows])
    ax.invert_yaxis()
    ax.set_xlim(0, 100)
    ax.set_xlabel("share of liquidation episodes (%)")
    ax.xaxis.grid(True, color=GRID)
    ax.set_axisbelow(True)
    ax.spines["left"].set_visible(False)
    ax.tick_params(axis="y", length=0)
    if len(rows) > 3:
        ax.axhline(2.8, color=GRAY, linewidth=0.8, linestyle=":")
        ax.text(100, 2.95, "Proposal D-009, not adopted (hatched)", ha="right", va="top",
                fontsize=8, color=TEXT2)
    ax.legend(loc="upper center", bbox_to_anchor=(0.45, 1.13), ncol=4, frameon=False, fontsize=9)
    ax.set_title("How many Phoenix liquidations PerpChute would have prevented",
                 loc="left", color=TEXT, pad=30, fontsize=12)
    fig.subplots_adjust(left=0.22, right=0.98, top=0.83, bottom=0.2)
    held = ", ".join(f"{100 * held_12h(load(p)):.1f}%" for p, _ in PRESETS)
    _foot(fig, "Prevented = no liquidation within 4h of the trigger. Still open after 12h: "
               f"{held} (conservative, balanced, aggressive).")
    fig.savefig(path, dpi=150)
    plt.close(fig)
    return path


def fig_kept(path: Path) -> Path:
    fig, axes = plt.subplots(1, 3, figsize=(9, 3.6), sharey=True)
    bins = np.linspace(0, 1, 21)
    for ax, (p, trig) in zip(axes, PRESETS, strict=True):
        prev = [e for e in load(p)["events"] if e["prevented"]]
        n = len(prev)
        kept = [e["kept_fraction"] for e in prev if e["reliquidated_at"] is None]
        later = n - len(kept)
        ax.hist(kept, bins=bins, color=BLUE, edgecolor="white", linewidth=1.5,
                weights=np.full(len(kept), 100 / n))
        ax.bar(0.025, 100 * later / n, width=0.05, color=GRAY, edgecolor="white", linewidth=1.5)
        ax.text(0.07, 100 * later / n, f"liquidated\n4–12 h later\n{later / n:.0%}",
                fontsize=8, color=TEXT2, va="top")
        med = float(np.median(kept))
        ax.axvline(med, color=TEXT, linewidth=1, linestyle="--")
        ax.text(med + 0.02, 36, f"median {med:.0%}\n(still open)", fontsize=8, color=TEXT,
                va="top")
        ax.set_title(f"{p.capitalize()} (trigger {trig}), n={n:,}", fontsize=9,
                     color=TEXT, loc="left")
        ax.set_ylim(0, 38)
        ax.set_xlim(0, 1)
        ax.xaxis.set_major_formatter(matplotlib.ticker.PercentFormatter(1.0))
        ax.yaxis.grid(True, color=GRID)
        ax.set_axisbelow(True)
    axes[0].set_ylabel("% of prevented episodes")
    axes[1].set_xlabel("share of the position the trader still holds after the rescue")
    fig.suptitle("Prevented liquidations: how much of the position the trader keeps",
                 x=0.01, ha="left", color=TEXT, fontsize=12)
    fig.subplots_adjust(left=0.08, right=0.98, top=0.8, bottom=0.27, wspace=0.08)
    _foot(fig, "Blue: still open 12h after the trigger, by share kept. The Guard closes at most "
               "75% (bps of the current position) per 24h, so ~40–45% is the floor at full use.")
    fig.savefig(path, dpi=150)
    plt.close(fig)
    return path


def fig_lead(path: Path) -> Path:
    """Survival curve: share of episodes with at least x minutes between trigger and liquidation."""
    fig, ax = plt.subplots(figsize=(9, 4.2))
    xs = np.logspace(np.log10(0.1), np.log10(24 * 60), 240)
    for (p, trig), color in zip(PRESETS, [BLUE, ORANGE, AQUA], strict=True):
        ev = load(p)["events"]
        lead = np.array([e["lead_min"] if not e["too_late"] else -1.0 for e in ev])
        share = [(lead >= x).mean() * 100 for x in xs]
        in_time = (lead >= 0).mean() * 100
        ax.plot(xs, share, color=color, linewidth=2, label=f"{p.capitalize()} (trigger {trig})")
        ax.text(xs[0] * 1.05, share[0] + 1.5, f"{in_time:.0f}% in time", color=TEXT, fontsize=8)
    ax.set_xscale("log")
    ax.set_xticks([0.1, 0.5, 1, 5, 15, 60, 240, 1440],
                  ["6 s", "30 s", "1 min", "5 min", "15 min", "1 h", "4 h", "24 h"])
    ax.set_ylim(0, 100)
    ax.set_ylabel("% of episodes")
    ax.set_xlabel("warning time: trigger → actual liquidation (at least)")
    ax.yaxis.grid(True, color=GRID)
    ax.xaxis.grid(True, color=GRID)
    ax.set_axisbelow(True)
    ax.legend(frameon=False, fontsize=9, loc="upper right")
    ax.set_title("How much warning a score trigger gives before a Phoenix liquidation",
                 loc="left", color=TEXT, fontsize=12)
    fig.subplots_adjust(left=0.08, right=0.98, top=0.9, bottom=0.24)
    _foot(fig, "Too late = trigger and liquidation in the same 1-minute candle (not counted as "
               "rescuable). A higher trigger fires later.")
    fig.savefig(path, dpi=150)
    plt.close(fig)
    return path


def build_all(out: Path = OUT) -> list[Path]:
    out.mkdir(parents=True, exist_ok=True)
    return [fig_outcomes(out / "replay_outcomes.png"), fig_kept(out / "replay_position_kept.png"),
            fig_lead(out / "replay_warning_time.png")]


if __name__ == "__main__":
    for f in build_all():
        print(f.relative_to(RISK), f"{f.stat().st_size / 1e3:.0f} kB")
