/** Serializable data the server page hands to the 3D cockpit. Every number here is real (or labelled by `source`). */

export interface CockpitAccount {
  authority: string;
  short: string;
  market: string; // "ETH-PERP long"
  score: number; // margin score, liquidation at 1000
  pLiq4h: number; // 0..1
  pLiq1h: number;
  liqDistPct: number | null; // price move to liquidation, %
  leverage: number;
  notionalUsd: number;
  tier: string;
}

export interface CockpitRescue {
  kind: "CancelRiskIncreasing" | "ReduceOnly";
  market: string;
  preScore: number;
  postScore: number;
  bountyUsdc: number;
  sizeLots: string;
}

export interface CockpitReplay {
  episodes: number;
  notLiq4hPct: number;
  stillOpen12hPct: number | null;
  tooLate: number | null;
  medianWarningMin: number | null;
  windowText: string;
  real: boolean;
}

export interface CockpitData {
  trigger: number; // conservative preset trigger score
  accountsSource: "live" | "fixture" | "synthetic" | "unavailable";
  accounts: CockpitAccount[]; // riskiest first, dust filtered
  rescues: CockpitRescue[]; // recorded fork rescues, in order
  rescueTrader: string | null;
  replay: CockpitReplay;
  /** Recent SOL closes for the horizon ridge, oldest first. Empty when Phoenix candles were unreachable. */
  horizon: number[];
}
