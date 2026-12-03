"use client";

import { useCallback, useEffect, useState } from "react";
import { PRESETS, type PresetName } from "@ripcord/shared";
import type { TraderView } from "@/lib/types";
import { pct, usd } from "@/lib/format";
import { PlanCard } from "./PlanCard";
import { PositionsTable } from "./PositionsTable";
import { RiskGauge } from "./RiskGauge";
import { Card } from "./ui/Card";
import { DataBadge } from "./ui/DataBadge";
import { TierPill } from "./ui/TierPill";

const REFRESH_MS = 20_000;
const PRESET_NAMES: PresetName[] = ["conservative", "balanced", "aggressive"];

type State = { status: "loading" } | { status: "error"; message: string } | { status: "ok"; view: TraderView; at: number };

export function TraderRiskPanel({ authority }: { authority: string }) {
  const [preset, setPreset] = useState<PresetName>("balanced");
  const [state, setState] = useState<State>({ status: "loading" });
  const [subIdx, setSubIdx] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await fetch(`/api/trader/${authority}?preset=${preset}`, { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      setState({ status: "ok", view: body as TraderView, at: Date.now() });
    } catch (err) {
      setState((prev) => (prev.status === "ok" ? prev : { status: "error", message: err instanceof Error ? err.message : String(err) }));
    } finally {
      setRefreshing(false);
    }
  }, [authority, preset]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(t);
  }, [load]);

  if (state.status === "loading") return <PanelSkeleton />;
  if (state.status === "error")
    return (
      <Card className="p-6">
        <p className="text-danger text-sm">Could not read this trader: {state.message}</p>
        <button onClick={() => void load()} className="border-line mt-4 rounded-full border px-4 py-1.5 text-sm">
          Try again
        </button>
      </Card>
    );

  const { view } = state;
  if (!view.exists || view.subaccounts.length === 0)
    return (
      <Card className="text-mute p-8 text-center text-sm">
        No Phoenix trader account for this wallet (trader index {view.pdaIndex}). Nothing to protect yet.
      </Card>
    );

  const sub = view.subaccounts[Math.min(subIdx, view.subaccounts.length - 1)];
  const policy = PRESETS[preset];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <DataBadge source={view.dataSource} />
        <span className="text-mute">
          {view.source === "phoenix-rest" ? "Phoenix API" : view.source === "hawkeye-rpc" ? "On-chain (Hawkeye)" : "Fixture"}
          {view.slot ? ` · slot ${view.slot.toLocaleString("en-US")}` : ""} · updated {new Date(state.at).toLocaleTimeString()}
          {refreshing ? " · refreshing…" : ""}
        </span>
      </div>
      {view.notes.map((n) => (
        <p key={n} className="text-mute border-line rounded-xl border px-3 py-2 text-xs">{n}</p>
      ))}

      {view.subaccounts.length > 1 && (
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Subaccounts">
          {view.subaccounts.map((s, i) => (
            <button
              key={s.trader.subaccountIndex}
              role="tab"
              aria-selected={i === subIdx}
              onClick={() => setSubIdx(i)}
              className={`rounded-full border px-3 py-1 text-xs ${i === subIdx ? "border-chute text-chute" : "border-line text-mute hover:text-text"}`}
            >
              {s.isolated ? `Isolated #${s.trader.subaccountIndex}` : "Cross margin"} · {s.tier === "Safe" ? "safe" : s.tier}
            </button>
          ))}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <Card className="p-6">
          <div className="flex items-center justify-between">
            <h3 className="font-medium">Risk</h3>
            <TierPill tier={sub.tier} />
          </div>
          <div className="mt-2 flex justify-center">
            <RiskGauge score={sub.score} tier={sub.tier} trigger={policy.triggerScore} target={policy.targetScore} />
          </div>
          <dl className="mt-2 grid grid-cols-3 gap-3 text-sm">
            <Stat label="P(liq 1h)" value={sub.pLiq ? pct(sub.pLiq.h1h) : "—"} hint={sub.pLiq ? undefined : "engine offline"} />
            <Stat label="Collateral" value={usd(sub.effectiveCollateralUsd)} />
            <Stat label="Maint. margin" value={usd(sub.maintenanceMarginUsd)} />
          </dl>
          <p className="text-mute mt-4 text-xs">
            Score = maintenance margin ÷ effective collateral × 1000. Ticks mark the {preset} target ({policy.targetScore}) and trigger (
            {policy.triggerScore}).
          </p>
        </Card>

        <Card className="p-6">
          <div className="mb-4 flex flex-wrap gap-2" role="radiogroup" aria-label="Policy preset">
            {PRESET_NAMES.map((p) => (
              <button
                key={p}
                role="radio"
                aria-checked={p === preset}
                onClick={() => setPreset(p)}
                className={`rounded-full border px-3 py-1 text-xs capitalize ${p === preset ? "border-chute bg-chute/10 text-chute" : "border-line text-mute hover:text-text"}`}
              >
                {p} · {PRESETS[p].triggerScore}/{PRESETS[p].targetScore}
              </button>
            ))}
          </div>
          <PlanCard plan={sub.plan} />
        </Card>
      </div>

      <Card className="p-6">
        <h3 className="mb-4 font-medium">
          Positions <span className="text-mute text-sm font-normal">({sub.positions.length}, closest to liquidation first)</span>
        </h3>
        <PositionsTable positions={sub.positions} />
      </Card>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div>
      <dt className="text-mute text-xs">{label}</dt>
      <dd className="mt-0.5 font-medium tabular-nums">{value}</dd>
      {hint && <dd className="text-mute text-[11px]">{hint}</dd>}
    </div>
  );
}

function PanelSkeleton() {
  return (
    <div className="grid animate-pulse gap-4 lg:grid-cols-2" aria-busy="true" aria-label="Loading trader risk">
      <div className="bg-panel border-line h-72 rounded-2xl border" />
      <div className="bg-panel border-line h-72 rounded-2xl border" />
      <div className="bg-panel border-line h-40 rounded-2xl border lg:col-span-2" />
    </div>
  );
}
