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
 * Fallback (rescuer not configured or not reachable): replays packages/shared/fixtures/rescue-events.json
 * on a loop, with `source: "fixture"` so the UI shows the demo-data badge.
 * INTEGRATION: rescuer SSE (Agent B). Assumes default `message` frames or `event: rescue`, `data: <RescueEvent JSON>`.
 */
const enc = new TextEncoder();
const frame = (event: string | null, data: unknown) => enc.encode(`${event ? `event: ${event}\n` : ""}data: ${JSON.stringify(data)}\n\n`);

const FIXTURE_FIRST_MS = 1500;
const FIXTURE_EVERY_MS = 9000;
const HEARTBEAT_MS = 15000;

export async function GET(req: Request) {
  const upstream = USE_FIXTURES ? null : await connectRescuer(req.signal);
  return new Response(upstream ? liveStream(upstream, req.signal) : fixtureStream(req.signal), {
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

function fixtureStream(signal: AbortSignal): ReadableStream<Uint8Array> {
  const fixtures = rescueEventsFixture as RescueEvent[];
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
      send(frame("source", { source: "fixture" }));
      let n = 0;
      const next = () => {
        const f = fixtures[n % fixtures.length];
        // Fresh id + timestamp so the loop animates; numbers stay the fixture's and the UI marks them as demo data.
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
