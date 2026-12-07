"use client";

import { useCallback, useEffect, useState } from "react";
import { PRESETS, type PresetName } from "@ripcord/shared";
import type { PlanFallback, TraderView } from "@/lib/types";
import { pct, usdAmount } from "@/lib/format";
import { PlanCard } from "./PlanCard";
import { PositionsTable } from "./PositionsTable";
import { RiskGauge } from "./RiskGauge";
import { Card } from "./ui/Card";
import { DataBadge } from "./ui/DataBadge";
import { TierPill } from "./ui/TierPill";

const REFRESH_MS = 20_000;
/** Start of lib's note when the Phoenix REST read fails (web/lib/traderView.ts). */
const REST_NOTE = "Phoenix API unavailable";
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
        <p className="text-text text-sm">Couldn&apos;t read this trader right now.</p>
        <p className="text-mute mt-1 text-sm">Phoenix may be busy or rate-limiting us. The panel retries every {REFRESH_MS / 1000} s.</p>
        <p className="text-label mt-2 font-mono text-[11px] break-words">{state.message}</p>
        <button onClick={() => void load()} className="btn btn-quiet mt-4 min-h-9 text-sm">
          Try again now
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
  // Phoenix REST failed and lib fell back to Hawkeye over RPC: margin only, no position rows, no plan.
  const onChainOnly = view.source === "hawkeye-rpc";
  const restNote = view.notes.find((n) => n.startsWith(REST_NOTE));
  const phoenixLimited = !!restNote && /429|rate.?limit/i.test(restNote);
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
      {onChainOnly ? (
        <Notice lead={phoenixLimited ? "Phoenix is rate-limiting us right now" : "The Phoenix API isn't answering right now"} detail={restNote}>
          , so this shows the account&apos;s margin read straight from Solana. Positions, the plan and the probability of liquidation fill
          in when Phoenix answers. This panel checks again every {REFRESH_MS / 1000} s.
        </Notice>
      ) : (
        view.riskEngineIssue && <EngineNotice issue={view.riskEngineIssue} />
      )}
      {view.notes
        // The engine and Phoenix API notes are replaced by the notices above, in plainer words.
        .filter((n) => !(view.riskEngineIssue && n.startsWith("Risk engine ")) && !n.startsWith(REST_NOTE))
        .map((n) => (
          <p key={n} className="text-mute border-line rounded-xl border px-3 py-2 text-xs">
            {n}
          </p>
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
            <Stat label="P(liq 1h)" value={sub.pLiq ? pct(sub.pLiq.h1h) : "—"} hint={sub.pLiq ? undefined : onChainOnly ? "needs Phoenix data · retrying" : pLiqHint(view.riskEngineIssue)} />
            <Stat label="Collateral" value={usdAmount(sub.effectiveCollateralUsd)} />
            <Stat label="Maint. margin" value={usdAmount(sub.maintenanceMarginUsd)} />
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
          {sub.plan ? (
            <PlanCard plan={sub.plan} />
          ) : onChainOnly ? (
            <div>
              <h3 className="font-medium">What PerpChute would do now</h3>
              <p className="text-mute mt-3 text-sm">The plan needs this trader&apos;s positions from Phoenix. It appears on the next refresh that gets them.</p>
            </div>
          ) : null}
        </Card>
      </div>

      <Card className="p-6">
        {onChainOnly ? (
          <>
            <h3 className="mb-4 font-medium">Positions</h3>
            <p className="text-mute text-sm">Position rows come from the Phoenix API. They appear on the next refresh that gets them.</p>
          </>
        ) : (
          <>
            <h3 className="mb-4 font-medium">
              Positions <span className="text-mute text-sm font-normal">({sub.positions.length}, closest to liquidation first)</span>
            </h3>
            <PositionsTable positions={sub.positions} />
          </>
        )}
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

/** Short reason under a missing P(liq). */
function pLiqHint(issue: PlanFallback | undefined): string {
  if (issue?.why === "upstream") return "Phoenix rate-limited · retrying";
  if (issue?.why === "timeout") return "engine slow · retrying";
  return "not available right now";
}

/** What's missing and why, without sounding broken. The panel refreshes every 20 s, so it fills in by itself. */
function EngineNotice({ issue }: { issue: PlanFallback }) {
  const lead =
    issue.why === "upstream"
      ? "Phoenix is rate-limiting us right now"
      : issue.why === "timeout"
        ? "The risk engine is slow to answer right now"
        : issue.why === "offline"
          ? "The risk engine is unavailable right now"
          : `The risk engine returned an error (${issue.status})`;
  return (
    <Notice lead={lead}>
      , so the plan below is a local estimate and the probability of liquidation is left out. The margin numbers are live. This panel
      checks again every {REFRESH_MS / 1000} s.
    </Notice>
  );
}

/** A calm, warn-tinted note. `detail` (the raw upstream error) goes in a tooltip, not the copy. */
function Notice({ lead, detail, children }: { lead: string; detail?: string; children: React.ReactNode }) {
  return (
    <p
      className="border-warn/40 bg-warn/[0.06] text-mute flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-xs leading-relaxed"
      title={detail}
    >
      <span aria-hidden className="bg-warn mt-1 h-1.5 w-1.5 shrink-0 rounded-full" />
      <span>
        <span className="text-text">{lead}</span>
        {children}
      </span>
    </p>
  );
}

/** Loading: the panel's own shape, plus a line that explains a slow Phoenix answer instead of leaving blank boxes. */
function PanelSkeleton() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 3000);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading trader risk">
      <p className="text-mute flex items-center gap-2.5 text-sm" role="status">
        <span aria-hidden className="border-chute h-3.5 w-3.5 animate-spin rounded-full border-2 border-t-transparent" />
        {slow
          ? "Still waiting on Phoenix. It's busy or rate-limiting us right now; the panel fills in as soon as it answers."
          : "Reading this trader's margin from Phoenix…"}
      </p>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <Card className="p-6">
          <div className="flex items-center justify-between">
            <h3 className="font-medium">Risk</h3>
            <span className="h-5 w-14 animate-pulse rounded-full bg-white/[0.07]" />
          </div>
          <div className="mt-6 flex justify-center">
            <div className="h-28 w-56 animate-pulse rounded-t-full border-[10px] border-b-0 border-white/[0.07]" />
          </div>
          <dl className="mt-6 grid grid-cols-3 gap-3 text-sm">
            {["P(liq 1h)", "Collateral", "Maint. margin"].map((l) => (
              <div key={l}>
                <dt className="text-mute text-xs">{l}</dt>
                <dd className="mt-1.5 h-4 w-16 animate-pulse rounded bg-white/[0.07]" />
              </div>
            ))}
          </dl>
        </Card>
        <Card className="p-6">
          <h3 className="font-medium">What PerpChute would do now</h3>
          <div className="mt-4 h-4 w-3/4 animate-pulse rounded bg-white/[0.07]" />
          <div className="mt-3 h-4 w-1/2 animate-pulse rounded bg-white/[0.07]" />
          <div className="mt-6 h-10 animate-pulse rounded-xl bg-white/[0.05]" />
        </Card>
      </div>
      <Card className="p-6">
        <h3 className="font-medium">Positions</h3>
        <div className="mt-4 h-10 animate-pulse rounded-xl bg-white/[0.05]" />
      </Card>
    </div>
  );
}
