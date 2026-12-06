/** Cockpit dimensions in metres. The instrument panel is a tilted slab; everything on it uses panel-local x/y. */

export const PANEL = {
  w: 2.36,
  h: 0.62,
  depth: 0.06,
  /** World position of the panel centre and its tilt (top edge leans away from the pilot). */
  pos: [0, 0.86, 0] as [number, number, number],
  tilt: -0.3,
};

export const GAUGES = {
  g2: { x: -0.74, y: 0.03, r: 0.128 }, // P(liq) / rescues / open at 12h
  g1: { x: -0.35, y: 0.03, r: 0.165 }, // margin score (the big one)
  g3: { x: 0.49, y: 0.03, r: 0.128 }, // leverage / bounty / warning
  clock: { x: 0.83, y: 0.1, r: 0.075 },
};

export const MFD = { x: 0.07, y: -0.025, w: 0.3, h: 0.225 };

export const LAMPS = {
  x: 0.07,
  y: 0.205,
  cols: 3,
  w: 0.088,
  h: 0.034,
  gapX: 0.098,
  gapY: 0.042,
  order: ["shadow", "fork", "watching", "armed", "deployed", "liq"] as const,
  labels: { shadow: "SHADOW", fork: "FORK", watching: "WATCHING", armed: "ARMED", deployed: "DEPLOYED", liq: "LIQ" },
};

export const SWITCHES = {
  y: -0.225,
  x0: -0.98,
  step: 0.168,
  labels: ["WATCH", "ALERTS", "SHADOW", "GUARD", "ESCROW", "CANCEL", "REDUCE", "COOLDN", "BOUNTY", "TELEGRM"],
};

export const KNOB = { x: 0.83, y: -0.1, r: 0.034 };

export const LINK_LAMPS = { x: -1.04, y0: 0.12, step: 0.085, labels: ["PHX", "RISK", "RPLY"] };

/** Panel-local → texture pixels for the silkscreen. */
export function toPx(x: number, y: number, cw: number, ch: number): [number, number] {
  return [((x + PANEL.w / 2) / PANEL.w) * cw, ((PANEL.h / 2 - y) / PANEL.h) * ch];
}
