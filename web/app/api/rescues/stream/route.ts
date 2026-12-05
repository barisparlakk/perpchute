import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { RescueEvent } from "@ripcord/shared";
import rescueEventsFixture from "@ripcord/shared/fixtures/rescue-events.json";
import { USE_FIXTURES } from "@/lib/env";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// Vercel Hobby caps function time; the stream then ends and EventSource reconnects (events dedupe by id).
export const maxDuration = 60;

/**
 * SSE for the rescue timeline.
 * Live: proxies the rescuer's `GET /events` (Agent B, SPEC §6) byte for byte, after one
 * `event: source` frame saying where the data comes from. The browser never sees RESCUER_EVENTS_URL.
 * Fallback 1 (rescuer not configured or not reachable): replays REAL rescues recorded on the fork, from
 * web/data/recorded-rescues.jsonl (B's rescuer/data/events.jsonl, one RescueEvent per line), with `source: "recorded"`.
 * Fallback 2 (no recording): replays packages/shared/fixtures/rescue-events.json with `source: "fixture"` (demo badge).
 * The three sources are never mixed in one stream.
 * INTEGRATION: rescuer SSE (Agent B). Assumes default `message` frames or `event: rescue`, `data: <RescueEvent JSON>`.
 */
const enc = new TextEncoder();
const frame = (event: string | null, data: unknown) => enc.encode(`${event ? `event: ${event}\n` : ""}data: ${JSON.stringify(data)}\n\n`);

const FIXTURE_FIRST_MS = 1500;
const FIXTURE_EVERY_MS = 9000;
const HEARTBEAT_MS = 15000;

const RECORDED_PATH = join(process.cwd(), "data", "recorded-rescues.jsonl");

/** Rescues recorded on the fork (fork mode only, valid RescueEvents). null when there is no recording. */
async function recordedEvents(): Promise<RescueEvent[] | null> {
  try {
    const lines = (await readFile(RECORDED_PATH, "utf8")).split("\n").filter((l) => l.trim());
    const evs = lines
      .map((l) => {
        try {
          return JSON.parse(l) as RescueEvent;
        } catch {
          return null;
        }
      })
      .filter((e): e is RescueEvent => !!e && e.mode === "fork" && typeof e.preScore === "number" && typeof e.postScore === "number" && !!e.trader);
    return evs.length ? evs.sort((a, b) => a.ts - b.ts) : null;
  } catch {
    return null;
  }
}

export async function GET(req: Request) {
  const upstream = USE_FIXTURES ? null : await connectRescuer(req.signal);
  if (upstream) return sse(liveStream(upstream, req.signal));
  const recorded = USE_FIXTURES ? null : await recordedEvents();
  return sse(
    recorded
      ? loopStream(recorded, "recorded", req.signal)
      : loopStream(rescueEventsFixture as RescueEvent[], "fixture", req.signal),
  );
}

function sse(body: ReadableStream<Uint8Array>) {
  return new Response(body, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}

async function connectRescuer(clientSignal: AbortSignal): Promise<ReadableStream<Uint8Array> | null> {
  const base = process.env.RESCUER_EVENTS_URL?.replace(/\/+$/, "");
  if (!base) return null;
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  clientSignal.addEventListener("abort", onAbort);
  const connectTimer = setTimeout(() => ctrl.abort(), 3000);
  try {
    const res = await fetch(`${base}/events`, { headers: { accept: "text/event-stream" }, cache: "no-store", signal: ctrl.signal });
    clearTimeout(connectTimer);
    if (!res.ok || !res.body) {
      ctrl.abort();
      return null;
    }
    return res.body;
  } catch {
    clearTimeout(connectTimer);
    clientSignal.removeEventListener("abort", onAbort);
    return null;
  }
}

function liveStream(upstream: ReadableStream<Uint8Array>, signal: AbortSignal): ReadableStream<Uint8Array> {
  const reader = upstream.getReader();
  return new ReadableStream({
    async start(controller) {
      controller.enqueue(enc.encode("retry: 3000\n\n"));
      controller.enqueue(frame("source", { source: "live" }));
      try {
        while (!signal.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          controller.enqueue(value);
        }
      } catch {
        /* upstream dropped: close, the browser reconnects and we retry (or fall back) */
      }
      try {
        controller.close();
      } catch {
        /* already closed */
      }
    },
    cancel() {
      void reader.cancel().catch(() => {});
    },
  });
}

/** Replays `fixtures` on a loop with fresh ids/timestamps; `source` tells the UI which badge to show. */
function loopStream(fixtures: RescueEvent[], source: "fixture" | "recorded", signal: AbortSignal): ReadableStream<Uint8Array> {
  // One pending timer per loop (event, heartbeat), so a long-lived stream doesn't accumulate handles.
  const timers: { event?: ReturnType<typeof setTimeout>; beat?: ReturnType<typeof setTimeout> } = {};
  const clearAll = () => {
    clearTimeout(timers.event);
    clearTimeout(timers.beat);
  };
  return new ReadableStream({
    start(controller) {
      const send = (bytes: Uint8Array) => {
        try {
          controller.enqueue(bytes);
        } catch {
          stop();
        }
      };
      const stop = () => {
        clearAll();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };
      signal.addEventListener("abort", stop);

      send(enc.encode("retry: 3000\n\n"));
      send(frame("source", { source, recordedAt: source === "recorded" ? fixtures[fixtures.length - 1].ts : undefined }));
      let n = 0;
      const next = () => {
        const f = fixtures[n % fixtures.length];
        // Fresh id + timestamp so the loop animates; numbers stay as recorded / as in the fixture, and the UI labels the source.
        send(frame("rescue", { ...f, id: `${f.id}-${n}`, ts: Date.now() } satisfies RescueEvent));
        n++;
        timers.event = setTimeout(next, FIXTURE_EVERY_MS);
      };
      timers.event = setTimeout(next, FIXTURE_FIRST_MS);
      const beat = () => {
        send(enc.encode(": keep-alive\n\n"));
        timers.beat = setTimeout(beat, HEARTBEAT_MS);
      };
      timers.beat = setTimeout(beat, HEARTBEAT_MS);
    },
    cancel() {
      clearAll();
    },
  });
}
