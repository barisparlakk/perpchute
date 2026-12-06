/**
 * What every instrument should read right now, from the tour position, the clock and the real data.
 * Computed once per frame by <Driver/>, read by every instrument in its own useFrame.
 */
import { cockpit, RESCUE_TIMELINE as T } from "./store";
import type { GaugeSpec, HudContent, MfdContent } from "./textures";
import type { CockpitData } from "./types";

export type Mode = "live" | "rescue" | "replay";

export interface GaugeTarget {
  spec: GaugeSpec;
  specKey: string;
  value: number;
  readout: string;
  tone?: "amber" | "paper" | "red";
}

export interface Lamps {
  shadow: boolean;
  fork: boolean;
  watching: boolean;
  armed: boolean;
  deployed: boolean;
  liq: boolean;
}

export interface FrameState {
  mode: Mode;
  g1: GaugeTarget;
  g2: GaugeTarget;
  g3: GaugeTarget;
  mfd: MfdContent;
  mfdKey: string;
  hud: HudContent;
  hudKey: string;
  lamps: Lamps;
  /** 0..1 how far the guard cover is open, the handle pulled, the canopy deployed. */
  cover: number;
  handle: number;
  canopy: number;
  /** Seconds since the boot sequence began. */
  boot: number;
  /** Rescue time in ms (−1 = not pulled). */
  rescueMs: number;
  /** The account the panel is reading (live mode), for click-through to shadow mode. */
  account: string | null;
}

let scoreSpecCache: { trigger: number; spec: GaugeSpec } | null = null;
const SCORE_SPEC = (trigger: number): GaugeSpec => {
  if (scoreSpecCache?.trigger !== trigger) scoreSpecCache = { trigger, spec: makeScoreSpec(trigger) };
  return scoreSpecCache.spec;
};
const makeScoreSpec = (trigger: number): GaugeSpec => ({
  label: "Margin score",
  unit: "",
  min: 0,
  max: 1000,
  major: 100,
  minor: 20,
  labelEvery: 200,
  notch: trigger,
  redFrom: 900,
  safeTo: 500,
});
const PLIQ_SPEC: GaugeSpec = { label: "P(liq) 4h", unit: "%", min: 0, max: 100, major: 10, minor: 2, labelEvery: 20 };
const LEV_SPEC: GaugeSpec = { label: "Leverage", unit: "×", min: 0, max: 50, major: 5, minor: 1, labelEvery: 10 };
const RESCUES_SPEC: GaugeSpec = { label: "Rescues", unit: "", min: 0, max: 4, major: 1, minor: 0.25, labelEvery: 1 };
const BOUNTY_SPEC: GaugeSpec = {
  label: "Bounty paid",
  unit: "USDC",
  min: 0,
  max: 0.5,
  major: 0.05,
  minor: 0.01,
  labelEvery: 0.1,
  fmtTick: (v) => v.toFixed(1),
};
const NOTLIQ_SPEC: GaugeSpec = { label: "Not liq ≤4h", unit: "%", min: 0, max: 100, major: 10, minor: 2, labelEvery: 20 };
let notliqCache: { notch: number | null; spec: GaugeSpec } | null = null;
const notliqSpec = (notch: number | null): GaugeSpec => {
  if (notliqCache?.notch !== notch) notliqCache = { notch, spec: notch == null ? NOTLIQ_SPEC : { ...NOTLIQ_SPEC, notch } };
  return notliqCache.spec;
};
const OPEN12_SPEC: GaugeSpec = { label: "Open at 12h", unit: "%", min: 0, max: 100, major: 10, minor: 2, labelEvery: 20 };
const WARN_SPEC: GaugeSpec = { label: "Warning", unit: "min", min: 0, max: 15, major: 1, minor: 0.5, labelEvery: 5 };

const fmtPct = (p: number) => (p < 0.001 ? "<0.1" : (p * 100).toFixed(1));
const ease = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : 1 - Math.pow(1 - t, 3));

let rescueEnteredAt = -1;

/** A live reading exists for the current live station (the hero needs a live account, not demo data). */
function hasLive(data: CockpitData, p: number) {
  if (data.accounts.length === 0) return false;
  return p >= 0.5 || data.accountsSource === "live";
}

export function computeFrame(data: CockpitData, now: number, bootStart: number): FrameState {
  const p = cockpit.progress;
  const mode: Mode = p < 1.5 ? "live" : p < 2.5 ? "rescue" : "replay";
  const boot = (now - bootStart) / 1000;

  // Auto-pull shortly after the rescue station settles; reset when the visitor scrolls back up.
  if (mode === "rescue") {
    if (rescueEnteredAt < 0) rescueEnteredAt = now;
    if (cockpit.rescueAt < 0 && now - rescueEnteredAt > 1600 && Math.abs(p - 2) < 0.2) {
      cockpit.rescueAt = now;
      cockpit.listeners.forEach((l) => l());
    }
  } else {
    rescueEnteredAt = -1;
    if (mode === "live" && cockpit.rescueAt >= 0) {
      cockpit.rescueAt = -1;
      cockpit.listeners.forEach((l) => l());
    }
  }
  const rescueMs = cockpit.rescueAt >= 0 ? now - cockpit.rescueAt : -1;

  const lamps: Lamps = { shadow: mode !== "rescue", fork: mode === "rescue", watching: mode === "live", armed: false, deployed: false, liq: false };
  let cover = 0;
  let handle = 0;
  let canopy = 0;
  if (rescueMs >= 0) {
    const rm = cockpit.reducedMotion;
    cover = rm ? 1 : ease((rescueMs - T.coverOpen) / 380);
    handle = rm ? 1 : ease((rescueMs - T.handlePulled) / 420);
    canopy = rm ? 1 : ease((rescueMs - T.canopyStart) / (T.canopyOpen - T.canopyStart));
  }
  if (mode === "replay") canopy = 1; // the chute stays open over the replay view

  let g1: GaugeTarget;
  let g2: GaugeTarget;
  let g3: GaugeTarget;
  let mfd: MfdContent;
  let mfdKey: string;
  let hud: HudContent;
  let account: string | null = null;
  const rp = data.replay;

  if (mode === "live" && !hasLive(data, p)) {
    // No live reading for this station (empty watchlist, demo data on the hero): the panel shows the replay set.
    ({ g1, g2, g3 } = replayGauges(data));
    const empty = data.accounts.length === 0;
    mfd = {
      title: empty ? "Watchlist · no readings" : "Watchlist · demo data",
      lines: [
        { k: "Watchlist", v: empty ? "no live reading" : "demo data", tone: "amber" },
        { k: "Panel shows", v: "replay set" },
        { k: "Not liq ≤4h", v: `${data.replay.notLiq4hPct.toFixed(1)}%`, tone: "amber" },
        { k: "Episodes", v: data.replay.episodes.toLocaleString("en-US") },
      ],
      tape: null,
      footer: "shadow mode · nothing sent",
    };
    mfdKey = `live-fallback:${empty}`;
    hud = {
      top: "SHADOW · NO LIVE READING",
      big: rp.notLiq4hPct.toFixed(1),
      bigLabel: "% NOT LIQ ≤4H · REPLAY",
      tape: null,
      trigger: data.trigger,
      chute: 0,
      bottom: `${rp.episodes.toLocaleString("en-US")} REAL LIQUIDATIONS`,
    };
  } else if (mode === "live") {
    const n = data.accounts.length;
    const idx = n === 0 ? -1 : p < 0.5 ? 0 : Math.floor(now / 3200) % n;
    const a = idx >= 0 ? data.accounts[idx] : null;
    const demo = data.accountsSource !== "live";
    account = a?.authority ?? null;
    g1 = { spec: SCORE_SPEC(data.trigger), specKey: "score", value: a?.score ?? 0, readout: a ? String(Math.round(a.score)) : "---", tone: a && a.score >= data.trigger ? "amber" : "paper" };
    g2 = { spec: PLIQ_SPEC, specKey: "pliq", value: a ? a.pLiq4h * 100 : 0, readout: a ? fmtPct(a.pLiq4h) : "---" };
    g3 = { spec: LEV_SPEC, specKey: "lev", value: a?.leverage ?? 0, readout: a ? a.leverage.toFixed(1) : "---" };
    // No mainnet account is protected by a Guard, so ARMED never lights in shadow mode.
    mfd = a
      ? {
          title: demo ? "Watchlist · demo data" : "Watchlist · live",
          lines: [
            { k: "Account", v: a.short },
            { k: "Market", v: a.market },
            { k: "Score", v: `${Math.round(a.score)} / ${data.trigger}`, tone: a.score >= data.trigger ? "amber" : "paper" },
            { k: "P(liq) 1h", v: `${fmtPct(a.pLiq1h)}%` },
            { k: "Notional", v: `$${Math.round(a.notionalUsd).toLocaleString("en-US")}` },
            { k: "Tier", v: a.tier, tone: a.tier === "Safe" ? "safe" : "amber" },
          ],
          tape: a.liqDistPct,
          footer: `${idx + 1}/${n} · shadow mode · nothing sent`,
        }
      : { title: "Watchlist", lines: [{ k: "Status", v: "No readings", tone: "mute" }], tape: null, footer: "shadow mode · nothing sent" };
    mfdKey = `live:${idx}:${a?.score}:${a?.pLiq1h}`;
    hud = {
      top: demo ? "SHADOW · DEMO DATA" : "SHADOW · WATCHING",
      big: a ? String(Math.round(a.score)) : "---",
      bigLabel: "MARGIN SCORE",
      tape: a ? a.score : null,
      trigger: data.trigger,
      chute: 0,
      bottom: a ? `${a.market.toUpperCase()} · TRIGGER ${data.trigger}` : `TRIGGER ${data.trigger}`,
    };
  } else if (mode === "rescue") {
    const r0 = data.rescues[0];
    const r1 = data.rescues[1];
    const before = data.accounts[0]?.score ?? 620;
    let score = r0 ? r0.preScore : before;
    let bounty = 0;
    let count = 0;
    let step = 0;
    if (rescueMs >= 0 && r0) {
      if (rescueMs >= T.firstAction) {
        score = r0.postScore;
        bounty = r0.bountyUsdc;
        count = 1;
        step = 1;
      }
      if (r1 && rescueMs >= T.firstAction + 1400) {
        score = r1.preScore; // the recorded score before the second rescue
        step = 2;
      }
      if (r1 && rescueMs >= T.secondAction) {
        score = r1.postScore;
        bounty += r1.bountyUsdc;
        count = 2;
        step = 3;
      }
    }
    const over = score >= data.trigger;
    g1 = { spec: SCORE_SPEC(data.trigger), specKey: "score", value: score, readout: String(Math.round(score)), tone: over ? "amber" : "paper" };
    g2 = { spec: RESCUES_SPEC, specKey: "rescues", value: count, readout: String(count) };
    g3 = { spec: BOUNTY_SPEC, specKey: "bounty", value: bounty, readout: bounty.toFixed(2) };
    lamps.armed = over && Math.floor(now / 300) % 2 === 0;
    lamps.deployed = handle > 0.6;
    const lines: MfdContent["lines"] = [];
    if (r0) lines.push({ k: "Trigger", v: `score ${r0.preScore} > ${data.trigger}`, tone: "amber" });
    if (r0 && step >= 1) lines.push({ k: kindText(r0.kind), v: `${r0.preScore} → ${r0.postScore}`, tone: "safe" });
    if (r1 && step >= 2) lines.push({ k: "Score back up", v: `${r1.preScore} > ${data.trigger}`, tone: "amber" });
    if (r1 && step >= 3) lines.push({ k: kindText(r1.kind, r1.sizeLots), v: `${r1.preScore} → ${r1.postScore}`, tone: "safe" });
    if (step >= 1) lines.push({ k: "Bounty", v: `${bounty.toFixed(2)} USDC` });
    if (rescueMs < 0) lines.push({ k: "Ripcord", v: "ready", tone: "mute" });
    mfd = { title: "Rescue log · fork", lines, tape: null, footer: "recorded on a mainnet fork" };
    mfdKey = `rescue:${step}:${rescueMs < 0}`;
    const deployed = rescueMs >= T.canopyStart;
    hud = {
      top: rescueMs < 0 ? "FORK · RIPCORD READY" : deployed ? "CHUTE DEPLOYED" : "RIPCORD PULLED",
      big: String(Math.round(score)),
      bigLabel: "MARGIN SCORE",
      tape: score,
      trigger: data.trigger,
      chute: canopy,
      bottom: step >= 1 ? `BOUNTY ${bounty.toFixed(2)} USDC · RECORDED ON A FORK` : "RECORDED ON A MAINNET FORK",
    };
  } else {
    const r = data.replay;
    ({ g1, g2, g3 } = replayGauges(data));
    mfd = {
      title: "Replay · conservative",
      lines: [
        { k: "Episodes", v: r.episodes.toLocaleString("en-US") },
        { k: "Not liq ≤4h", v: `${r.notLiq4hPct.toFixed(1)}%`, tone: "amber" },
        ...(r.stillOpen12hPct != null ? [{ k: "Open at 12h", v: `${r.stillOpen12hPct.toFixed(1)}%` }] : []),
        ...(r.tooLate != null ? [{ k: "Too late", v: r.tooLate.toLocaleString("en-US") }] : []),
        ...(r.medianWarningMin != null ? [{ k: "Median warning", v: `${r.medianWarningMin.toFixed(1)} min` }] : []),
        { k: "Window", v: r.windowText },
      ],
      tape: null,
      footer: r.real ? "real phoenix liquidations · backtest" : "demo data",
    };
    mfdKey = "replay";
    hud = {
      top: "REPLAY · CONSERVATIVE",
      big: r.notLiq4hPct.toFixed(1),
      bigLabel: "% NOT LIQ ≤4H",
      after: r.stillOpen12hPct != null ? `${r.stillOpen12hPct.toFixed(1)}% OPEN AT 12H` : undefined,
      tape: null,
      trigger: data.trigger,
      chute: 1,
      bottom: `${r.episodes.toLocaleString("en-US")} REAL LIQUIDATIONS`,
    };
  }

  // Self-test on power-up: every lamp lights once, the display runs its checks, then settles.
  if (boot > 0.5 && boot < 1.3) {
    lamps.shadow = lamps.fork = lamps.watching = lamps.armed = lamps.deployed = lamps.liq = true;
  }
  if (boot < 1.9) {
    const live = data.accountsSource === "live";
    const step = Math.floor(boot / 0.3);
    mfd = {
      title: "PC-1 self test",
      lines: [
        { k: "Gauges", v: step >= 1 ? "sweep ok" : "…", tone: step >= 1 ? "safe" : "mute" },
        { k: "Lamps", v: step >= 2 ? "test ok" : "…", tone: step >= 2 ? "safe" : "mute" },
        { k: "Phoenix link", v: step >= 3 ? (live ? "live" : "demo data") : "…", tone: step >= 3 ? (live ? "safe" : "amber") : "mute" },
        { k: "Replay set", v: step >= 4 ? `${data.replay.episodes.toLocaleString("en-US")} ep` : "…", tone: step >= 4 ? "safe" : "mute" },
        { k: "Mode", v: step >= 5 ? "shadow, read-only" : "…", tone: step >= 5 ? "amber" : "mute" },
      ],
      tape: null,
      footer: "perpchute guard panel",
    };
    mfdKey = `boot:${step}`;
  }

  const hudKey = `${hud.top}|${hud.big}|${hud.after ?? ""}|${hud.tape == null ? "" : Math.round(hud.tape)}|${Math.round(hud.chute * 40)}|${hud.bottom}`;
  return { mode, g1, g2, g3, mfd, mfdKey, hud, hudKey, lamps, cover, handle, canopy, boot, rescueMs, account };
}

function replayGauges(data: CockpitData): { g1: GaugeTarget; g2: GaugeTarget; g3: GaugeTarget } {
  const r = data.replay;
  return {
    g1: { spec: notliqSpec(r.stillOpen12hPct), specKey: `notliq:${r.stillOpen12hPct}`, value: r.notLiq4hPct, readout: r.notLiq4hPct.toFixed(1), tone: "amber" },
    g2:
      r.stillOpen12hPct != null
        ? { spec: OPEN12_SPEC, specKey: "open12", value: r.stillOpen12hPct, readout: r.stillOpen12hPct.toFixed(1) }
        : { spec: PLIQ_SPEC, specKey: "pliq", value: 0, readout: "---" },
    g3: { spec: WARN_SPEC, specKey: "warn", value: r.medianWarningMin ?? 0, readout: r.medianWarningMin != null ? r.medianWarningMin.toFixed(1) : "---" },
  };
}

function kindText(kind: string, lots?: string) {
  return kind === "CancelRiskIncreasing" ? "Cancel orders" : `Trim ${lots ?? ""} lots`.replace("  ", " ");
}
