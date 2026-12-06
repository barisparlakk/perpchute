import Link from "next/link";
import type { ReactNode } from "react";
import { PRESETS, type RiskSnapshot } from "@ripcord/shared";
import { DataBadge } from "@/components/ui/DataBadge";
import { Gauge } from "@/components/ui/Gauge";
import { Readout, ReadoutRows, Status } from "@/components/ui/Readout";
import { perpSymbol, shortAddr, usd } from "@/lib/format";
import type { ReplayData } from "@/lib/replay";

/**
 * 2D (SVG) versions of the hero instrument. They are the server-rendered poster under the 3D cockpit:
 * shown while WebGL loads, and for good when WebGL isn't available.
 */

export const TRIGGER = PRESETS.conservative.triggerScore; // 700: the preset the replay headline uses
export const LIQUIDATION_SCORE = 1000;

/**
 * Share of all 2,771 conservative-preset episodes still open 12h after the trigger (D-013).
 * Fallback only: the Risk API sends `stillOpen12hPct` in the replay summary (D-014). The constant is shown only next to
 * the exact result set it was computed from.
 */
export const STILL_OPEN_12H_PCT = 33.2;
export const STILL_OPEN_12H_EPISODES = 2771;

/** Share still open 12h after the trigger: the Risk API's figure, else the D-013 constant for its own result set, else none. */
export function stillOpen12h(replay: ReplayData): number | null {
  // Optional field (D-014); read structurally so this builds before and after the shared type has it.
  const s = replay.summary as ReplayData["summary"] & { stillOpen12hPct?: number | null };
  if (typeof s.stillOpen12hPct === "number" && Number.isFinite(s.stillOpen12hPct)) return s.stillOpen12hPct;
  const same = replay.origin !== "fixture" && s.preset === "conservative" && s.liquidationsInWindow === STILL_OPEN_12H_EPISODES;
  return same ? STILL_OPEN_12H_PCT : null;
}

// ---------- hero instruments ----------

function InstrumentFrame({ children, label }: { children: ReactNode; label: string }) {
  return (
    <figure aria-label={label} className="border-line bg-panel relative rounded-lg border p-5 sm:p-7" style={{ ["--i" as string]: 1 }}>
      {children}
    </figure>
  );
}

export function AccountInstrument({ snap }: { snap: RiskSnapshot }) {
  const p = [...snap.positions].sort((a, b) => distance(a) - distance(b))[0];
  const dist = p ? distance(p) : Infinity;
  const above = snap.score >= TRIGGER;
  const p4h = snap.pLiq.h4h;
  return (
    <InstrumentFrame label="Live margin reading of the riskiest watched Phoenix account">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="label-inst">Highest score on the watchlist</p>
          <p className="readout mt-1.5 text-sm">
            {shortAddr(snap.trader.authority)}
            {p && (
              <span className="text-mute">
                {" "}
                · {perpSymbol(p.symbol)} {p.side} {p.leverage.toFixed(1)}×
              </span>
            )}
          </p>
        </div>
        <DataBadge source="live" />
      </div>

      <Gauge
        className="mx-auto mt-2 max-w-[480px]"
        min={0}
        max={LIQUIDATION_SCORE}
        value={Math.min(snap.score, LIQUIDATION_SCORE)}
        majorStep={250}
        minorStep={50}
        labelStep={250}
        bands={[{ from: 900, to: 1000, tone: "danger" }]}
        marks={[{ value: TRIGGER, label: `Trigger ${TRIGGER}` }]}
        title={`Margin score ${Math.round(snap.score)} of ${LIQUIDATION_SCORE}; the conservative trigger is ${TRIGGER}`}
      />

      <div className="mt-2 grid grid-cols-2 items-end gap-6">
        <Readout size="xl" value={Math.round(snap.score)} label={`Margin score · liq at ${LIQUIDATION_SCORE}`} tone={above ? "chute" : "text"} />
        <Readout size="lg" value={pctText(p4h)} unit="%" label="P(liq) · next 4h" className="text-right" />
      </div>

      <ReadoutRows
        className="mt-6"
        rows={[
          { label: "Liq distance", value: Number.isFinite(dist) ? `−${(dist * 100).toFixed(2)}%` : "—", tone: dist < 0.05 ? "danger" : "text" },
          { label: "Trigger", value: `score > ${TRIGGER}` },
          { label: "Position", value: p ? usd(p.notionalUsd) : "—" },
        ]}
      />

      <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
        <Status tone={above ? "chute" : "mute"}>{above ? "Above trigger" : "Watching"}</Status>
        <Link href={`/shadow/${snap.trader.authority}`} className="btn btn-signal">
          Simulate the rescue
        </Link>
      </div>
      <p className="label-inst text-faint mt-4 normal-case tracking-normal">
        Read {timeUtc(snap.ts)} UTC · positions over $100 · shadow mode, nothing is sent
      </p>
    </InstrumentFrame>
  );
}

export function ReplayInstrument({ replay, open12h }: { replay: ReplayData; open12h: number | null }) {
  const s = replay.summary;
  const x = replay.extra;
  return (
    <InstrumentFrame label="Replay of real Phoenix liquidations with the conservative preset">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="label-inst">Replay · conservative preset</p>
          <p className="readout mt-1.5 text-sm">
            {s.liquidationsInWindow.toLocaleString("en-US")} liquidations <span className="text-mute">· {windowText(s.window)}</span>
          </p>
        </div>
        <ReplayBadge replay={replay} />
      </div>

      <Gauge
        className="mx-auto mt-2 max-w-[480px]"
        min={0}
        max={100}
        value={s.preventedPct}
        majorStep={25}
        minorStep={5}
        labelStep={25}
        format={(v) => `${v}`}
        marks={open12h != null ? [{ value: open12h, label: "12h", tone: "mute" }] : []}
        title={`${s.preventedPct.toFixed(1)} percent of replayed liquidations were not liquidated within 4 hours of the trigger`}
      />

      <div className="mt-2 grid grid-cols-2 items-end gap-6">
        <Readout size="xl" value={s.preventedPct.toFixed(1)} unit="%" label="Not liquidated within 4h" tone="chute" />
        {open12h != null ? (
          <Readout size="lg" value={open12h.toFixed(1)} unit="%" label="Still open after 12h" className="text-right" />
        ) : (
          <Readout size="lg" value={s.liquidationsPrevented.toLocaleString("en-US")} label="Episodes" className="text-right" />
        )}
      </div>

      <ReadoutRows
        className="mt-6"
        rows={[
          { label: "Trigger", value: `score > ${TRIGGER}` },
          ...(x?.medianLeadMin != null ? [{ label: "Median warning", value: `${x.medianLeadMin.toFixed(1)} min` }] : []),
          ...(x?.tooLate != null ? [{ label: "Triggered too late", value: x.tooLate.toLocaleString("en-US") }] : []),
        ]}
      />

      <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
        <Status tone="mute">No watched account near liquidation now</Status>
        <Link href="/replay" className="btn btn-signal">
          Open the replay lab
        </Link>
      </div>
    </InstrumentFrame>
  );
}

export function ReplayBadge({ replay }: { replay: ReplayData }) {
  if (replay.source !== "live") return <DataBadge source={replay.source} />;
  return <DataBadge source="live" label="Real liquidations" title="Replayed on real Phoenix liquidation records (backtest, not a live feed)" />;
}

// ---------- helpers ----------

export function distance(p: RiskSnapshot["positions"][number]): number {
  if (p.liqPrice == null || p.markPrice <= 0) return Infinity;
  return Math.abs(p.markPrice - p.liqPrice) / p.markPrice;
}

/** Probability as a percent with one decimal; "<0.1" instead of a flat 0.0 the model never means. */
export const pctText = (p: number) => (p < 0.001 ? "<0.1" : (p * 100).toFixed(1));

/** Hero account: highest margin score among positions worth at least $100 (dust accounts read as noise). */
export function riskiest(items: RiskSnapshot[]): RiskSnapshot | null {
  const real = items.filter((s) => s.positions.some((p) => p.notionalUsd >= 100));
  return real.sort((a, b) => b.score - a.score)[0] ?? null;
}

export function timeUtc(ts: number): string {
  return new Date(ts).toISOString().slice(11, 19);
}

export function windowText(w: { from: number; to: number }): string {
  const f = (t: number) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  return `${f(w.from)} to ${f(w.to)}`;
}
