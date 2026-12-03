import { appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { RescueEvent, RescuerStats } from "@ripcord/shared";

type Listener = (e: RescueEvent) => void;

/** Append-only event log (events.jsonl) + in-memory index + live subscribers (SSE). */
export class EventStore {
  private readonly events: RescueEvent[] = [];
  private readonly listeners = new Set<Listener>();

  constructor(
    private readonly path: string | null,
    private readonly maxInMemory = 5000
  ) {}

  /** Load previous events from disk (missing file = empty). Bad lines are skipped, not fatal. */
  async load(): Promise<number> {
    if (!this.path) return 0;
    let text = "";
    try {
      text = await readFile(this.path, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return 0;
      throw e;
    }
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try {
        this.remember(JSON.parse(line) as RescueEvent);
      } catch {
        /* skip corrupt line */
      }
    }
    return this.events.length;
  }

  async append(e: RescueEvent): Promise<void> {
    if (this.path) {
      await mkdir(dirname(this.path), { recursive: true });
      await appendFile(this.path, JSON.stringify(e) + "\n", "utf8");
    }
    this.remember(e);
    for (const l of this.listeners) {
      try {
        l(e);
      } catch {
        /* a broken subscriber must not break the rescuer */
      }
    }
  }

  list(limit = 100): RescueEvent[] {
    return this.events.slice(-limit);
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  /** Per-rescuer totals of one mode: fork (real Guard rescues) or replay (simulated bots, D-210). Never mixed. */
  stats(mode: "fork" | "replay" = "fork"): RescuerStats[] {
    const by = new Map<string, { rescues: number; bounty: bigint; last: number | null }>();
    for (const e of this.events) {
      if (!e.rescuer || e.mode !== mode) continue;
      const s = by.get(e.rescuer) ?? { rescues: 0, bounty: 0n, last: null };
      s.rescues += 1;
      s.bounty += BigInt(e.bountyUsdcAtoms);
      s.last = Math.max(s.last ?? 0, e.ts);
      by.set(e.rescuer, s);
    }
    return [...by.entries()]
      .map(([rescuer, s]) => ({ rescuer, rescues: s.rescues, bountiesUsdcAtoms: s.bounty.toString(), lastRescueTs: s.last }))
      .sort((a, b) => b.rescues - a.rescues);
  }

  private remember(e: RescueEvent) {
    this.events.push(e);
    if (this.events.length > this.maxInMemory) this.events.splice(0, this.events.length - this.maxInMemory);
  }
}
