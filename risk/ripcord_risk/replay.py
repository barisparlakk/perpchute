"""Replay lab (SPEC §7.2, M4): real Phoenix liquidations, replayed with a Ripcord policy on.

    uv run python -m ripcord_risk.replay --preset balanced      # writes data/replay/<preset>.json

Data (all real, D-005/D-008): liquidation events from /v1/trades/{sym}/fills, liquidatee from Helius
program logs, 1m mark candles, MM rate from the market config. Window 2026-11-03 → 12-03.

Reconstruction (documented in DATA.md; reported, never hidden):
* One episode = consecutive liquidations of the same trader PDA + market within 30 min. Q = total
  size closed, L = first liquidation fill price (stand-in for the liquidation price), r = MM rate.
* Isolated single-position view: EC(p) = r·Q·L + Q·(p − L) (long; mirrored for short),
  MM(p) = r·Q·p. Only the price path matters (D-009).
* Trigger: last upward crossing of policy.triggerScore on 1m mark closes before the liquidation
  bar. A trigger that is not at least one full bar before the liquidation counts as too late.
* Rescue: at the trigger bar close, close the smallest 5%-of-current step ≤ maxStepBps that
  reaches targetScore (else maxStep). Re-check each later bar while score ≥ trigger. Like the
  Guard (D-011), step bps are of the CURRENT position and their sum is capped at maxTotalBps;
  a step improving the score by less than minImprovement is rejected. Steps are whole base lots
  (floored); a position too small for one lot at maxStepBps cannot be rescued.
  Cost per step = ASSUMED_SLIPPAGE_BPS (no historical book exists) + the market taker fee.
  Bounty per step = min(bountyBase + bountyBps·notional, bountyCap) (paid from escrow).
* After the trigger, the position (smaller) is liquidated if markLow (long) / markHigh (short)
  of any bar reaches the new liquidation price before the horizon.
* $ saved at horizon H = equity_with(H) − equity_without(H) − bounties, where equity_without is
  what the trader kept after the real liquidation (EC at L minus the taker fee on the close;
  Phoenix charges no liquidation fee, D-008) and equity_with marks the kept position at the
  H-bar mark close. It can be negative.
* False positives cannot be measured on a liquidated-only set: the summary reports 0 and says so
  in `notes`; real false positives come from the forward snapshot logger.
"""

from __future__ import annotations

import argparse
import bisect
import json
import statistics
from collections import defaultdict
from dataclasses import asdict, dataclass, field

from .data import liquidations as L
from .data.candles import BAR_MS, fetch_1m, window
from .data.phoenix import RISK_DIR, PhoenixClient
from .engine import lot_decimals
from .planner import PRESETS
from .replay_checks import episodes, load_resolved, mm_rate
from .schemas import Policy

ASSUMED_SLIPPAGE_BPS = 10.0
HORIZONS_MIN = {"h1h": 60, "h4h": 240, "h12h": 720}
MAIN_HORIZON = "h4h"
GRID = 0.05
OUT_DIR = RISK_DIR / "data" / "replay"


@dataclass
class Pos:
    side: str
    q: float  # base size still open
    ec: float  # collateral at price `p_ref`
    p_ref: float
    r: float

    def ec_at(self, p: float) -> float:
        d = (p - self.p_ref) if self.side == "long" else (self.p_ref - p)
        return self.ec + self.q * d

    def score_at(self, p: float) -> float:
        ec = self.ec_at(p)
        mm = self.r * self.q * p
        if mm <= 0:
            return 0.0
        return 9999.0 if ec <= 0 else 1000.0 * mm / ec

    def liq_price(self) -> float | None:
        """Solve ec_at(p) = r·q·p."""
        if self.q <= 0:
            return None
        if self.side == "long":
            den = self.q * (1 - self.r)
            p = (self.q * self.p_ref - self.ec) / den
        else:
            p = (self.ec + self.q * self.p_ref) / (self.q * (1 + self.r))
        return p if p > 0 else None


@dataclass
class Step:
    t: int
    price: float
    frac_of_original: float
    size: float
    cost_usd: float
    bounty_usd: float
    score_before: float
    score_after: float
    step_bps: int = 0  # fraction of the CURRENT position, as the Guard counts it


@dataclass
class EpisodeResult:
    symbol: str
    side: str
    trader_pda: str | None
    authority: str | None
    pda_index: int
    subaccount_index: int
    liquidated_at: int
    liq_price: float
    size: float
    notional_usd: float
    trigger_at: int | None
    lead_min: float | None
    too_late: bool
    steps: list[Step] = field(default_factory=list)
    reliquidated_at: int | None = None
    kept_fraction: float = 1.0
    equity_without: float = 0.0
    equity_with: dict[str, float | None] = field(default_factory=dict)
    saved: dict[str, float | None] = field(default_factory=dict)
    prevented: bool = False
    loss_after_trigger_usd: float = 0.0
    rejected_min_improvement: int = 0  # bars where the best allowed step improved < minImprovement
    too_small_bars: int = 0  # bars where the largest allowed step floors to 0 base lots
    window_used_at_trigger_bps: int = 0  # Guard window already used by this trader's earlier episodes


def bounty_usd(policy: Policy, notional: float) -> float:
    base = int(policy.bounty_base) / 1e6
    cap = int(policy.bounty_cap) / 1e6
    return min(base + notional * policy.bounty_bps / 10_000, cap)


WINDOW_MS = 216_000 * 400  # Guard window, 216,000 slots at a nominal 400 ms (~24h)
SLOT_MS = 400


@dataclass
class GuardWindow:
    """One Protection's rolling state (Guard `apply_window` + cooldown), shared by every episode
    of the same trader account, so a trader liquidated again within 24h starts with less room.
    Episodes run one after another in liquidation-time order; when two of a trader's episodes
    overlap in time, the later one sees all of the earlier one's steps (slightly conservative)."""
    max_total_bps: int
    cooldown_ms: int
    start: int | None = None
    used: int = 0
    last_t: int | None = None

    def used_at(self, t: int) -> int:
        return 0 if self.start is None or t - self.start >= WINDOW_MS else self.used

    def cooling(self, t: int) -> bool:
        return self.last_t is not None and 0 <= t - self.last_t < self.cooldown_ms

    def add(self, t: int, bps: int) -> None:
        if self.start is None or t - self.start >= WINDOW_MS:
            self.start, self.used = t, 0
        self.used += bps
        self.last_t = t


def new_window(policy: Policy) -> GuardWindow:
    return GuardWindow(policy.max_total_bps, policy.cooldown_slots * SLOT_MS)


def lots_of(q: float, lot_dec: int) -> int:
    return round(q * 10**lot_dec)


def rescue_step(pos: Pos, p: float, q0: float, policy: Policy, fee: float, used_bps: int,
                t: int, lot_dec: int | None = None) -> Step | None:
    """Smallest grid step reaching target, sized like the Guard (rules.rs, D-011).

    The Guard measures every step against the CURRENT position: `step_bps = ceil(size/|pos|)`
    must be ≤ maxStepBps, and the bps of all steps in the 216,000-slot (~24h) window add up to
    ≤ maxTotalBps (`apply_window`). So three balanced 25% steps use 7500 bps but close only
    1 − 0.75³ ≈ 58% of the original. `used_bps` is the window total so far, across all episodes
    of the trader account (GuardWindow).
    The grid is 5% of the current position. With `lot_dec` the size is floored to whole base
    lots like `max_step_lots`, and the bps counted are `ceil(lots/|pos lots|)` like `step_bps`;
    a grid step that floors to 0 lots is skipped. A step improving the score by less than
    minImprovement is rejected by the Guard: returns None (the caller counts it).
    """
    room_bps = policy.max_total_bps - used_bps
    if room_bps <= 0 or pos.q <= 0:
        return None
    s0 = pos.score_at(p)
    grid_bps = round(GRID * 10_000)
    cap = min(policy.max_step_bps, room_bps)
    grid = list(range(grid_bps, cap + 1, grid_bps))
    if cap % grid_bps:
        grid.append(cap)  # the last window room, e.g. 400 bps after ceil-rounded lot steps
    chosen = None
    for bps in grid:
        if lot_dec is None:
            q = pos.q * bps / 10_000
        else:
            pos_lots = lots_of(pos.q, lot_dec)
            size_lots = pos_lots * bps // 10_000
            if size_lots <= 0:
                continue
            q = size_lots / 10**lot_dec
            bps = -(-size_lots * 10_000 // pos_lots)  # rules::step_bps rounds up
        cost = q * p * (ASSUMED_SLIPPAGE_BPS / 10_000 + fee)
        trial = Pos(pos.side, pos.q - q, pos.ec_at(p) - cost, p, pos.r)
        s1 = trial.score_at(p)
        chosen = (bps, q, cost, s1)
        if s1 <= policy.target_score:
            break
    if chosen is None:
        return None
    bps, q, cost, s1 = chosen
    if s0 - s1 < policy.min_improvement:
        return None
    return Step(t=t, price=p, frac_of_original=q / q0, size=q, cost_usd=cost,
                bounty_usd=bounty_usd(policy, q * p), score_before=s0, score_after=s1,
                step_bps=bps)


def replay_episode(ep: list[L.LiqEvent], resolved: dict, bars: list[dict], times: list[int],
                   r: float, fee: float, policy: Policy, win: GuardWindow | None = None,
                   lot_dec: int | None = None) -> EpisodeResult | None:
    e0 = ep[0]
    q0 = sum(e.size for e in ep)
    liq = e0.price
    side = e0.side
    res = resolved.get(e0.signature) or {}
    i = bisect.bisect_right(times, e0.ts) - 1  # bar containing the liquidation
    if i < 2:
        return None
    out = EpisodeResult(
        symbol=e0.symbol, side=side, trader_pda=res.get("traderPda"),
        authority=res.get("authority"), pda_index=int(res.get("pdaIndex") or 0),
        subaccount_index=int(res.get("subaccountIndex") or 0), liquidated_at=e0.ts,
        liq_price=liq, size=q0, notional_usd=q0 * liq, trigger_at=None, lead_min=None,
        too_late=True,
    )
    # Without Ripcord: closed at the real fills; trader keeps EC(L) moved to the fill price,
    # minus the taker fee on the close (no liquidation fee, D-008).
    base = Pos(side, q0, r * q0 * liq, liq, r)
    fill_ec = sum(base.ec_at(e.price) * (e.size / q0) for e in ep)
    out.equity_without = fill_ec - sum(e.notional_usd for e in ep) * fee

    # Trigger: last upward crossing before the liquidation bar.
    j_below = None
    for j in range(i - 1, max(i - 24 * 60, 0), -1):
        if base.score_at(float(bars[j]["markClose"])) < policy.trigger_score:
            j_below = j
            break
    if j_below is None or j_below + 1 >= i:
        # Never below the trigger in 24h, or the crossing bar is the liquidation bar: too late.
        return out
    k = j_below + 1  # trigger fires at the close of bar k
    t_trig = int(bars[k]["time"]) + BAR_MS
    out.trigger_at, out.lead_min = t_trig, (e0.ts - t_trig) / 60_000
    out.too_late = False
    p_trig = float(bars[k]["markClose"])
    out.loss_after_trigger_usd = base.ec_at(p_trig) - out.equity_without

    pos = Pos(side, q0, base.ec_at(p_trig), p_trig, r)
    win = win or new_window(policy)
    out.window_used_at_trigger_bps = win.used_at(t_trig)
    bounties = 0.0
    end_idx = {h: min(k + m, len(bars) - 1) if k + m < len(bars) else None
               for h, m in HORIZONS_MIN.items()}
    last = max((v for v in end_idx.values() if v is not None), default=k)
    closed_ec: float | None = None
    for b in range(k, last + 1):
        bar = bars[b]
        if b > k:
            lp = pos.liq_price()
            hit = lp is not None and (
                float(bar["markLow"]) <= lp if side == "long" else float(bar["markHigh"]) >= lp
            )
            if hit:
                out.reliquidated_at = int(bar["time"])
                # liquidated at lp: trader keeps EC(lp) minus the taker fee on the close
                closed_ec = pos.ec_at(lp) - pos.q * lp * fee
                pos = Pos(side, 0.0, closed_ec, lp, r)
                end_bar_ec = closed_ec
                for h, idx in end_idx.items():
                    if idx is not None and idx >= b and h not in out.equity_with:
                        out.equity_with[h] = end_bar_ec
                break
        p = float(bar["markClose"])
        if pos.q > 0 and pos.score_at(p) >= policy.trigger_score:
            t_close = int(bar["time"]) + BAR_MS
            used_bps = win.used_at(t_close)
            st = None
            if not win.cooling(t_close):
                st = rescue_step(pos, p, q0, policy, fee, used_bps, t_close, lot_dec)
                cap_bps = min(policy.max_step_bps, policy.max_total_bps - used_bps)
                if st is None and cap_bps > 0:
                    if lot_dec is not None and lots_of(pos.q, lot_dec) * cap_bps // 10_000 == 0:
                        out.too_small_bars += 1
                    else:
                        out.rejected_min_improvement += 1
            if st is not None:
                pos = Pos(side, pos.q - st.size, pos.ec_at(p) - st.cost_usd, p, r)
                win.add(t_close, st.step_bps)
                bounties += st.bounty_usd
                out.steps.append(st)
        for h, idx in end_idx.items():
            if idx == b:
                out.equity_with[h] = pos.ec_at(p)
    for h, idx in end_idx.items():
        out.equity_with.setdefault(h, None if idx is None else out.equity_with.get(h))
    out.kept_fraction = pos.q / q0 if out.reliquidated_at is None else 0.0
    for h, eq in out.equity_with.items():
        out.saved[h] = None if eq is None else eq - out.equity_without - bounties
    main_idx = end_idx[MAIN_HORIZON]
    out.prevented = bool(out.steps) and (
        out.reliquidated_at is None
        or (main_idx is not None and out.reliquidated_at > int(bars[main_idx]["time"]))
    )
    return out


def run(preset: str, policy: Policy | None = None, symbols=L.DEFAULT_SYMBOLS) -> dict:
    policy = policy or PRESETS[preset]
    client = PhoenixClient(cache=False, retries=8)
    resolved = load_resolved()
    s0, s1 = window()
    start, end = L.day_ms(L.WINDOW_FROM), L.day_ms(L.WINDOW_TO)
    results: list[EpisodeResult] = []
    jobs = []
    decimals = lot_decimals(client)  # base lots, like the Guard's max_step_lots
    for sym in symbols:
        evs = L.group_events(L.load_fills(sym, start, end))
        if not evs:
            continue
        m = client.market(sym)
        r, fee = mm_rate(m), float(m.get("takerFee") or 0.0)
        bars = fetch_1m(sym, s0, s1, client)
        times = [int(b["time"]) for b in bars]
        for ep in episodes(evs, resolved):
            jobs.append((ep[0].ts, ep, bars, times, r, fee, decimals.get(sym)))
    # Time order across markets, so each trader account's Guard window carries forward.
    windows: dict[tuple, GuardWindow] = {}
    for _, ep, bars, times, r, fee, dec in sorted(jobs, key=lambda j: j[0]):
        res0 = resolved.get(ep[0].signature) or {}
        key = ((res0["authority"], int(res0.get("pdaIndex") or 0), int(res0.get("subaccountIndex") or 0))
               if res0.get("authority") else ("episode", ep[0].signature))
        win = windows.setdefault(key, new_window(policy))
        res = replay_episode(ep, resolved, bars, times, r, fee, policy, win, dec)
        if res is not None:
            results.append(res)
    return summarize(preset, policy, results, start, end)


def summarize(preset: str, policy: Policy, results: list[EpisodeResult], start: int, end: int
              ) -> dict:
    n = len(results)
    prevented = [x for x in results if x.prevented]
    by = defaultdict(list)
    for x in results:
        by[x.symbol].append(x)

    def saved(xs, h=MAIN_HORIZON):
        return sum(x.saved.get(h) or 0.0 for x in xs)

    bounties = sum(s.bounty_usd for x in results for s in x.steps)
    slippage = sum(s.cost_usd for x in results for s in x.steps)
    summary = {
        "preset": preset,
        "window": {"from": start, "to": end},
        "liquidationsInWindow": n,
        "liquidationsPrevented": len(prevented),
        "preventedPct": round(100 * len(prevented) / n, 2) if n else 0.0,
        "usdSaved": round(saved(results), 2),
        "bountiesPaidUsd": round(bounties, 2),
        "slippageCostUsd": round(slippage, 2),
        "falsePositiveRescues": 0,
        "falsePositiveCostUsd": 0.0,
        "byMarket": [
            {"symbol": s, "liquidations": len(xs), "prevented": sum(1 for x in xs if x.prevented),
             "usdSaved": round(saved(xs), 2)}
            for s, xs in sorted(by.items())
        ],
        "dataSource": "phoenix-rest",
        "stillOpen12hPct": round(100 * sum(1 for x in prevented if x.reliquidated_at is None) / n,
                                 2) if n else 0.0,
    }
    leads = [x.lead_min for x in results if x.lead_min is not None]
    extra = {
        "policy": policy.model_dump(by_alias=True),
        "assumptions": {
            "slippageBps": ASSUMED_SLIPPAGE_BPS,
            "liqPrice": "first liquidation fill price of the episode",
            "positionModel": "isolated single position, r = MM rate of tier 0",
            "mainHorizon": MAIN_HORIZON,
            "falsePositives": "not measurable on a liquidated-only set; reported as 0",
        },
        "tooLate": sum(1 for x in results if x.too_late),
        "triggered": sum(1 for x in results if x.steps),
        "medianLeadMin": round(statistics.median(leads), 2) if leads else None,
        "usdSavedByHorizon": {h: round(sum(x.saved.get(h) or 0.0 for x in results), 2)
                              for h in HORIZONS_MIN},
        "episodesWithHorizon": {h: sum(1 for x in results if x.saved.get(h) is not None)
                                for h in HORIZONS_MIN},
        "notionalLiquidatedUsd": round(sum(x.notional_usd for x in results), 2),
        "lossAfterTriggerUsd": round(sum(x.loss_after_trigger_usd for x in results), 2),
        "medianKeptFractionPrevented": (round(statistics.median(x.kept_fraction for x in prevented),
                                              3) if prevented else None),
        "resolvedTraders": sum(1 for x in results if x.authority),
        "stepSizing": "Guard: whole lots, step bps of the current position, sum ≤ maxTotalBps "
                      "(D-011)",
        "steps": sum(len(x.steps) for x in results),
        "barsRejectedMinImprovement": sum(x.rejected_min_improvement for x in results),
        "barsTooSmallForOneLot": sum(x.too_small_bars for x in results),
        "episodesTooSmallForOneLot": sum(1 for x in results if x.too_small_bars and not x.steps),
        "episodesStartingWithUsedWindow": sum(1 for x in results if x.window_used_at_trigger_bps),
    }
    return {"summary": summary, "extra": extra, "events": [asdict(x) for x in results]}


def main() -> None:
    ap = argparse.ArgumentParser(prog="ripcord_risk.replay")
    ap.add_argument("--preset", default="balanced", choices=sorted(PRESETS))
    ap.add_argument("--trigger", type=float, help="override triggerScore (what-if, e.g. D-009)")
    ap.add_argument("--target", type=float, help="override targetScore")
    ap.add_argument("--max-step-bps", type=int, help="override maxStepBps")
    ap.add_argument("--name", help="output name for a what-if run")
    a = ap.parse_args()
    pol = PRESETS[a.preset]
    upd = {k: v for k, v in (("trigger_score", a.trigger), ("target_score", a.target),
                             ("max_step_bps", a.max_step_bps)) if v is not None}
    pol = pol.model_copy(update=upd)
    name = a.name or a.preset
    out = run(a.preset, pol)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    (OUT_DIR / f"{name}.json").write_text(json.dumps(out))
    print(json.dumps(out["summary"], indent=1))
    print(json.dumps(out["extra"], indent=1, default=str))


if __name__ == "__main__":
    main()
