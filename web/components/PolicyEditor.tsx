"use client";

import { useState } from "react";
import { POLICY_BOUNDS, PRESETS, type Policy, type PresetName } from "@ripcord/shared";

const PRESET_COPY: Record<PresetName, { title: string; body: string }> = {
  conservative: { title: "Conservative", body: "Acts early and gently. Best if you sleep through volatility." },
  balanced: { title: "Balanced", body: "Steps in when liquidation is getting close. A sensible default." },
  aggressive: { title: "Aggressive", body: "Only acts near the edge, trims more each time. For active traders." },
};

type Key = "triggerScore" | "targetScore" | "maxStepBps" | "maxTotalBps" | "cooldownSlots" | "maxSlippageBps" | "bountyBps";
const SLIDERS: { key: Key; label: string; fmt: (v: number) => string; step: number }[] = [
  { key: "triggerScore", label: "Trigger score", fmt: (v) => String(v), step: 10 },
  { key: "targetScore", label: "Target score after rescue", fmt: (v) => String(v), step: 10 },
  { key: "maxStepBps", label: "Max closed per rescue", fmt: (v) => `${v / 100}%`, step: 100 },
  { key: "maxTotalBps", label: "Max closed per 24h", fmt: (v) => `${v / 100}%`, step: 500 },
  { key: "cooldownSlots", label: "Cooldown between rescues", fmt: (v) => `${v} slots (~${Math.round(v * 0.4)}s)`, step: 5 },
  { key: "maxSlippageBps", label: "Max slippage vs mark", fmt: (v) => `${v / 100}%`, step: 10 },
  { key: "bountyBps", label: "Rescuer bounty (of notional reduced)", fmt: (v) => `${v / 100}%`, step: 1 },
];

export function PolicyEditor({ value, onChange }: { value: { preset: PresetName | "custom"; policy: Policy }; onChange: (v: { preset: PresetName | "custom"; policy: Policy }) => void }) {
  const [advanced, setAdvanced] = useState(false);
  const p = value.policy;

  return (
    <div>
      <div className="grid gap-3 md:grid-cols-3" role="radiogroup" aria-label="Protection preset">
        {(Object.keys(PRESETS) as PresetName[]).map((name) => {
          const pre = PRESETS[name];
          const active = value.preset === name;
          return (
            <button
              key={name}
              role="radio"
              aria-checked={active}
              onClick={() => onChange({ preset: name, policy: { ...pre, ladder: [] } })}
              className={`rounded-2xl border p-5 text-left transition-colors ${active ? "border-chute bg-chute/5" : "border-line bg-panel hover:border-mute"}`}
            >
              <div className="flex items-center justify-between">
                <span className="font-medium">{PRESET_COPY[name].title}</span>
                {name === "balanced" && <span className="text-mute text-xs">default</span>}
              </div>
              <p className="text-mute mt-2 text-sm">{PRESET_COPY[name].body}</p>
              <p className="mt-3 font-mono text-xs tabular-nums">
                trigger {pre.triggerScore} · target {pre.targetScore} · ≤{pre.maxStepBps / 100}%/rescue
              </p>
            </button>
          );
        })}
      </div>

      <button onClick={() => setAdvanced((a) => !a)} className="text-mute hover:text-text mt-4 text-sm" aria-expanded={advanced}>
        {advanced ? "▾" : "▸"} Advanced{value.preset === "custom" ? " (custom)" : ""}
      </button>
      {advanced && (
        <div className="border-line mt-3 grid gap-5 rounded-2xl border p-5 md:grid-cols-2">
          {SLIDERS.map((s) => {
            const [lo, hi] = POLICY_BOUNDS[s.key];
            const max = s.key === "cooldownSlots" ? 500 : hi;
            return (
              <label key={s.key} className="block text-sm">
                <span className="flex justify-between">
                  <span className="text-mute">{s.label}</span>
                  <span className="tabular-nums">{s.fmt(p[s.key])}</span>
                </span>
                <input
                  type="range"
                  min={lo}
                  max={max}
                  step={s.step}
                  value={p[s.key]}
                  onChange={(e) => onChange({ preset: "custom", policy: { ...p, [s.key]: Number(e.target.value) } })}
                  className="accent-chute mt-2 w-full"
                />
              </label>
            );
          })}
          {p.targetScore >= p.triggerScore && <p className="text-danger text-sm md:col-span-2">The target must be below the trigger.</p>}
          <p className="text-mute text-xs md:col-span-2">
            Bounty per rescue: ${Number(p.bountyBase) / 1e6} + {p.bountyBps / 100}% of the notional reduced, capped at $
            {Number(p.bountyCap) / 1e6}. Same bounds the Guard enforces on-chain.
          </p>
        </div>
      )}
    </div>
  );
}
