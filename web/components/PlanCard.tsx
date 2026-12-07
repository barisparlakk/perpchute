import type { PlanFallback, PlanView } from "@/lib/types";
import { DataBadge } from "./ui/DataBadge";

function sourceLabel(plan: PlanView): string {
  if (plan.source !== "local-estimate") return plan.source === "risk-api" ? "PerpChute planner" : "Demo plan";
  return `${fallbackText(plan.fallback)}; showing a local estimate (slippage not modelled)`;
}

/** Why the planner isn't answering, in words a trader can read without alarm (#35). */
function fallbackText(f: PlanFallback | undefined): string {
  if (!f || f.why === "offline") return "Planner unavailable";
  if (f.why === "timeout") return "Planner is slow right now";
  if (f.why === "upstream") return "Phoenix is rate-limiting us";
  return `Planner returned ${f.status}`;
}

export function PlanCard({ plan }: { plan: PlanView | null }) {
  if (!plan) return null;
  const p = plan.plan;
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">What PerpChute would do now</h3>
        {plan.source === "fixture" ? <DataBadge source="fixture" /> : <span className="text-mute text-xs">{sourceLabel(plan)}</span>}
      </div>
      <p className={`mt-3 text-sm ${p.needed ? "text-text" : "text-mute"}`}>{p.reason}</p>
      {p.steps.length > 0 && (
        <ol className="mt-4 space-y-2">
          {p.steps.map((s, i) => (
            <li key={i} className="border-line flex items-center justify-between gap-3 rounded-xl border px-3 py-2 text-sm">
              <span>
                <span className="text-chute mr-2 font-mono text-xs">{i + 1}</span>
                {s.kind === "CancelRiskIncreasing"
                  ? `Cancel risk-increasing orders${s.symbol !== "ALL" ? ` on ${s.symbol}` : ""}`
                  : `Reduce-only close ${Math.round(s.reduceFraction * 100)}% of ${s.symbol}`}
              </span>
              <span className="text-mute tabular-nums">→ {Math.round(s.expectedScoreAfter)}</span>
            </li>
          ))}
        </ol>
      )}
      {p.needed && (
        <p className="text-mute mt-3 text-xs">
          Score {Math.round(p.preScore)} → {Math.round(p.expectedScoreAfter)}
          {plan.source !== "local-estimate" && plan.plan.pLiqAfter ? ` · P(liq 1h) after ${(plan.plan.pLiqAfter.h1h * 100).toFixed(0)}%` : ""}
        </p>
      )}
    </div>
  );
}
