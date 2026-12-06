"use client";

import { useEffect, useRef, useState } from "react";
import type { RescueEvent, RescueKind } from "@ripcord/shared";
import { perpSymbol, rescuerLabel, shortAddr } from "@/lib/format";
import { ParachuteMark } from "./ParachuteMark";
import { Card } from "./ui/Card";
import { DataBadge } from "./ui/DataBadge";
import { TierPill } from "./ui/TierPill";

type Source = "live" | "recorded" | "fixture";
type Conn = "connecting" | "open" | "reconnecting";

const MAX_EVENTS = 30;

function isRescueEvent(x: unknown): x is RescueEvent {
  const e = x as RescueEvent;
  return !!e && typeof e.id === "string" && typeof e.preScore === "number" && typeof e.postScore === "number" && !!e.trader;
}

/** Live rescue feed from the rescuer (SSE via /api/rescues/stream). */
export function RescueTimeline({ highlight }: { highlight?: string | null }) {
  const [source, setSource] = useState<Source | null>(null);
  const [conn, setConn] = useState<Conn>("connecting");
  const [events, setEvents] = useState<RescueEvent[]>([]);
  const sourceRef = useRef<Source | null>(null);
  const [recordedAt, setRecordedAt] = useState<number | null>(null);
  const now = useNow(1000);

  useEffect(() => {
    const es = new EventSource("/api/rescues/stream");
    const onSource = (m: MessageEvent) => {
      const { source: s, recordedAt: at } = JSON.parse(m.data) as { source: Source; recordedAt?: number };
      setRecordedAt(at ?? null);
      // Never mix demo and live events in one list.
      if (sourceRef.current && sourceRef.current !== s) setEvents([]);
      sourceRef.current = s;
      setSource(s);
    };
    const onRescue = (m: MessageEvent) => {
      let ev: unknown;
      try {
        ev = JSON.parse(m.data);
      } catch {
        return;
      }
      if (!isRescueEvent(ev)) return;
      const e = ev;
      setEvents((list) => (list.some((x) => x.id === e.id) ? list : [e, ...list].sort((a, b) => b.ts - a.ts).slice(0, MAX_EVENTS)));
    };
    es.addEventListener("source", onSource);
    es.addEventListener("rescue", onRescue);
    es.onmessage = onRescue; // rescuer frames without an event name
    es.onopen = () => setConn("open");
    es.onerror = () => setConn("reconnecting");
    return () => es.close();
  }, []);

  const [latest, ...older] = events;

  return (
    <Card className="p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="font-medium">Rescue timeline</h2>
          <ConnDot conn={conn} />
        </div>
        {source === "fixture" ? (
          <DataBadge source="fixture" />
        ) : source === "recorded" ? (
          <DataBadge source="synthetic" label="Recorded · fork demo" title="Real rescues recorded on the local mainnet fork, replayed here" />
        ) : source === "live" ? (
          <DataBadge source="live" label="Live · rescuer" title="Streamed from the PerpChute rescuer" />
        ) : null}
      </div>
      {source === "fixture" && (
        <p className="text-mute mt-1 text-xs">The rescuer isn&apos;t connected, so this replays sample rescues. Numbers are not real.</p>
      )}
      {source === "recorded" && (
        <p className="text-mute mt-1 text-xs">
          Replaying real rescues the Guard executed on a local mainnet fork
          {recordedAt ? ` (recorded ${new Date(recordedAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })})` : ""}. Times are
          replayed; scores, sizes and bounties are as recorded.
        </p>
      )}

      {!latest ? (
        <div className="border-line mt-5 flex items-center gap-3 rounded-2xl border border-dashed p-6">
          <ParachuteMark mono className="text-label h-7 w-5" />
          <p className="text-mute text-sm">
            {conn === "connecting" ? "Connecting to the rescuer…" : "Waiting for rescues. They appear here the moment the rescuer deploys the chute."}
          </p>
        </div>
      ) : (
        <>
          <HeroRescue key={latest.id} ev={latest} now={now} mine={!!highlight && latest.trader.authority === highlight} />
          {older.length > 0 && (
            <ol className="mt-4 space-y-2">
              {older.map((e) => (
                <RescueRow key={e.id} ev={e} now={now} mine={!!highlight && e.trader.authority === highlight} />
              ))}
            </ol>
          )}
        </>
      )}
    </Card>
  );
}

// ---------- hero: the before → after animation ----------

const ANIM_DELAY_MS = 500;
const ANIM_MS = 1800;

function HeroRescue({ ev, now, mine }: { ev: RescueEvent; now: number; mine: boolean }) {
  const score = useAnimatedNumber(ev.preScore, ev.postScore, ANIM_MS, ANIM_DELAY_MS);
  const done = score === ev.postScore;
  const bounty = Number(ev.bountyUsdcAtoms) / 1e6;

  return (
    <div className="border-chute/40 bg-chute/5 mt-5 rounded-2xl border p-5" aria-live="polite">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="flex items-center gap-2">
          <ParachuteMark className="text-text h-4 w-3" />
          <span className="text-chute font-medium">{ev.mode === "shadow" ? "PerpChute would deploy (simulated)" : ev.mode === "replay" ? "PerpChute deployed (replay)" : "PerpChute deployed"}</span>
          <KindChip kind={ev.kind} />
          <ModeChip mode={ev.mode} />
          {mine && <span className="bg-text/10 rounded-full px-2 py-0.5">Your account</span>}
        </span>
        <span className="text-mute">{ago(ev.ts, now)}</span>
      </div>

      <p className="mt-3 text-lg">
        {kindText(ev.kind, ev.symbol, ev.sizeLots)}
        {ev.kind === "CancelRiskIncreasing" && <span className="text-safe">, position untouched</span>}
        <span className="text-mute"> · {shortAddr(ev.trader.authority)}{ev.trader.subaccountIndex > 0 ? ` #${ev.trader.subaccountIndex}` : ""}</span>
      </p>

      <div className="mt-5 flex flex-wrap items-end gap-x-8 gap-y-4">
        <div>
          <p className="text-mute text-xs">Risk score</p>
          <p className="mt-1 flex items-baseline gap-3 tabular-nums">
            <span className="text-mute text-2xl line-through decoration-1">{Math.round(ev.preScore)}</span>
            <span className="text-mute">→</span>
            <span className={`text-5xl font-semibold tracking-tight ${scoreColor(score)}`}>{Math.round(score)}</span>
          </p>
        </div>
        <div className="flex items-center gap-2 pb-2">
          <TierPill tier={ev.preTier} />
          <span className="text-mute text-xs">→</span>
          <span className={`transition-opacity duration-500 ${done ? "opacity-100" : "opacity-0"}`}>
            <TierPill tier={ev.postTier} />
          </span>
        </div>
      </div>

      <ScoreBar pre={ev.preScore} current={score} />

      <dl className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
        <Fact k="Bounty paid" v={ev.mode === "shadow" ? "none (not sent)" : `$${bounty.toFixed(2)}`} />
        <Fact k="Rescuer" v={rescuerLabel(ev.rescuer)} mono={!!ev.rescuer && !ev.rescuer.startsWith("replay:")} />
        <Fact k="Slot" v={ev.slot != null ? ev.slot.toLocaleString("en-US") : "—"} mono />
        <Fact k="Transaction" v={ev.signature ? shortAddr(ev.signature) : ev.mode === "shadow" ? "simulated only" : "—"} mono />
      </dl>
    </div>
  );
}

/** 0–1000 scale; 1000 = maintenance margin equals collateral (liquidation). */
function ScoreBar({ pre, current }: { pre: number; current: number }) {
  const pct = (v: number) => `${Math.max(0, Math.min(100, v / 10))}%`;
  return (
    <div className="mt-5">
      <div className="bg-line relative h-2.5 rounded-full">
        <div className={`absolute inset-y-0 left-0 rounded-full ${barColor(current)}`} style={{ width: pct(current) }} />
        <div className="bg-text/60 absolute -top-1 h-4.5 w-px" style={{ left: pct(pre) }} title={`Before: ${Math.round(pre)}`} />
      </div>
      <div className="text-mute mt-1.5 flex justify-between text-[11px]">
        <span>0 · safe</span>
        <span>1000 · liquidation</span>
      </div>
    </div>
  );
}

// ---------- older rows ----------

function RescueRow({ ev, now, mine }: { ev: RescueEvent; now: number; mine: boolean }) {
  return (
    <li className="border-line flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-xl border px-3 py-2 text-sm">
      <span className="flex items-center gap-2">
        <ModeChip mode={ev.mode} />
        <KindChip kind={ev.kind} />
        <span>{kindText(ev.kind, ev.symbol, ev.sizeLots)}</span>
        {mine && <span className="text-mute text-xs">· yours</span>}
      </span>
      <span className="flex items-center gap-3 tabular-nums">
        <span>
          <span className="text-mute">{Math.round(ev.preScore)}</span> → <span className={scoreColor(ev.postScore)}>{Math.round(ev.postScore)}</span>
        </span>
        <TierPill tier={ev.postTier} />
        <span className="text-mute w-16 text-right text-xs">{ago(ev.ts, now)}</span>
      </span>
    </li>
  );
}

// ---------- bits ----------

function Fact({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  return (
    <div>
      <dt className="text-mute">{k}</dt>
      <dd className={`mt-0.5 ${mono ? "font-mono" : ""}`}>{v}</dd>
    </div>
  );
}

const MODE: Record<RescueEvent["mode"], { label: string; cls: string; title: string }> = {
  fork: { label: "Fork", cls: "bg-chute/15 text-chute", title: "Executed on the local mainnet fork" },
  shadow: { label: "Shadow", cls: "bg-line text-mute", title: "Simulated against mainnet, never sent" },
  replay: { label: "Replay", cls: "bg-line text-mute", title: "Historical replay" },
};

function ModeChip({ mode }: { mode: RescueEvent["mode"] }) {
  const m = MODE[mode];
  return <span title={m.title} className={`rounded-full px-2 py-0.5 text-xs ${m.cls}`}>{m.label}</span>;
}

function ConnDot({ conn }: { conn: Conn }) {
  const cls = conn === "open" ? "bg-safe" : conn === "connecting" ? "bg-mute animate-pulse" : "bg-warn animate-pulse";
  const label = conn === "open" ? "Connected" : conn === "connecting" ? "Connecting" : "Reconnecting";
  return <span title={label} aria-label={label} className={`h-2 w-2 rounded-full ${cls}`} />;
}

function kindText(kind: RescueKind, symbol: string, sizeLots: string): string {
  const sym = perpSymbol(symbol);
  if (kind === "CancelRiskIncreasing") return `Risky orders cancelled${sym && sym !== "ALL" ? ` on ${sym}` : ""}`;
  return `Position trimmed: reduce-only close of ${Number(sizeLots).toLocaleString("en-US")} lots ${sym}`;
}

const KIND: Record<RescueKind, { label: string; title: string }> = {
  CancelRiskIncreasing: { label: "Cancel", title: "Cancelled resting orders that would add to the position. The position itself was not touched." },
  ReduceOnly: { label: "Reduce", title: "Closed part of the position with a reduce-only order inside the price band." },
};

function KindChip({ kind }: { kind: RescueKind }) {
  const k = KIND[kind];
  return <span title={k.title} className="border-line rounded-full border px-2 py-0.5 text-xs">{k.label}</span>;
}

function scoreColor(s: number) {
  return s >= 900 ? "text-danger" : s >= 700 ? "text-warn" : "text-safe";
}
function barColor(s: number) {
  return s >= 900 ? "bg-danger" : s >= 700 ? "bg-warn" : "bg-safe";
}

function ago(ts: number, now: number) {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 5) return "just now";
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return new Date(ts).toLocaleDateString("en-US");
}

function useNow(everyMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

/** Eases from → to after a delay. Jumps straight to `to` when the user prefers reduced motion. */
function useAnimatedNumber(from: number, to: number, durationMs: number, delayMs: number) {
  const [v, setV] = useState(from);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setV(to);
      return;
    }
    let raf = 0;
    const start = performance.now() + delayMs;
    const tick = (t: number) => {
      const k = Math.min(1, Math.max(0, (t - start) / durationMs));
      const eased = 1 - (1 - k) ** 3;
      setV(k >= 1 ? to : from + (to - from) * eased);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    setV(from);
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [from, to, durationMs, delayMs]);
  return v;
}
