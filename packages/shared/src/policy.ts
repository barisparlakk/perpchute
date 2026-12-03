import type { Policy, PresetName } from "./types";

const base = {
  mode: "Auto",
  minImprovement: 50,
  maxTotalBps: 7500,
  cooldownSlots: 25, // ~10s
  maxSlippageBps: 100,
  bountyBase: "50000", // $0.05
  bountyBps: 10, // 0.1% of notional reduced
  bountyCap: "5000000", // $5
  ladder: [],
} as const;

export const PRESETS: Record<PresetName, Policy> = {
  conservative: { ...base, ladder: [], triggerScore: 700, targetScore: 500, maxStepBps: 2000 },
  balanced: { ...base, ladder: [], triggerScore: 800, targetScore: 600, maxStepBps: 2500 },
  aggressive: { ...base, ladder: [], triggerScore: 900, targetScore: 750, maxStepBps: 3500 },
};

/** Same bounds the Guard enforces in create_protection / update_policy. Keep in sync with programs/. */
export const POLICY_BOUNDS = {
  triggerScore: [300, 980],
  targetScore: [100, 950], // must be < triggerScore
  minImprovement: [10, 500],
  maxStepBps: [500, 5000],
  maxTotalBps: [500, 10000],
  cooldownSlots: [5, 10_000],
  maxSlippageBps: [10, 500],
  bountyBps: [0, 100],
} as const;
