import { createServer, type Server, type ServerResponse } from "node:http";
import type { TraderRef } from "@ripcord/shared";
import type { EventStore } from "./store";

export interface ServerInfo {
  mode: string;
  startedAt: number;
  lastTickAt: () => number | null;
  watched: () => number;
  /** Shadow mode only: GET /shadow/{authority}?sub=&pda= → health + plan + simulated before/after. */
  shadow?: (trader: TraderRef) => Promise<unknown>;
  /** Replay mode only: source label + running report, shown on /health (D-210). */
  replay?: () => unknown;
}

const SHADOW_CACHE_MS = 10_000;
const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

const HEARTBEAT_MS = 15_000;
const REPLAY_ON_CONNECT = 50;

/**
 * GET /events  → SSE stream of RescueEvent (`data: <json>`), replaying the last 50 first.
 *                `?format=json&limit=N` returns a JSON array instead (for non-SSE clients / tests).
 * GET /stats   → RescuerStats[]
 * GET /health  → { ok, mode, startedAt, lastTickAt, watched }
 * GET /shadow/{authority}?sub=0&pda=0 → shadow explain (shadow mode only; cached 10 s per trader)
 */
export function createEventServer(store: EventStore, info: ServerInfo): Server {
  const shadowCache = new Map<string, { at: number; body: Promise<unknown> }>();
  return createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    res.setHeader("access-control-allow-origin", "*");
    if (req.method === "OPTIONS") return void res.writeHead(204).end();
    if (req.method !== "GET") return json(res, 405, { error: "method not allowed" });

    switch (url.pathname) {
      case "/health":
        return json(res, 200, { ok: true, mode: info.mode, startedAt: info.startedAt, lastTickAt: info.lastTickAt(), watched: info.watched(), ...(info.replay ? { replay: info.replay() } : {}) });
      case "/stats":
        return json(res, 200, store.stats(info.mode === "replay" ? "replay" : "fork"));
      case "/events": {
        const limit = clampInt(url.searchParams.get("limit"), 1, 1000, 100);
        if (url.searchParams.get("format") === "json") return json(res, 200, store.list(limit));
        res.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-cache, no-transform",
          connection: "keep-alive",
        });
        res.write(": ripcord rescuer events\n\n");
        for (const e of store.list(REPLAY_ON_CONNECT)) res.write(sse(e));
        const unsubscribe = store.subscribe((e) => res.write(sse(e)));
        const hb = setInterval(() => res.write(": hb\n\n"), HEARTBEAT_MS);
        req.on("close", () => {
          clearInterval(hb);
          unsubscribe();
        });
        return;
      }
      default: {
        const m = url.pathname.match(/^\/shadow\/([^/]+)$/);
        if (m) {
          if (!info.shadow) return json(res, 404, { error: "shadow explain is only served in shadow mode" });
          if (!B58.test(m[1])) return json(res, 400, { error: "authority must be a base58 public key" });
          const trader = { authority: m[1], pdaIndex: clampInt(url.searchParams.get("pda"), 0, 255, 0), subaccountIndex: clampInt(url.searchParams.get("sub"), 0, 255, 0) };
          const key = `${trader.authority}:${trader.pdaIndex}:${trader.subaccountIndex}`;
          let hit = shadowCache.get(key);
          if (!hit || Date.now() - hit.at > SHADOW_CACHE_MS) {
            hit = { at: Date.now(), body: info.shadow(trader) };
            shadowCache.set(key, hit);
            if (shadowCache.size > 500) shadowCache.delete(shadowCache.keys().next().value!);
          }
          hit.body.then(
            (body) => json(res, body && (body as { health?: unknown }).health ? 200 : 404, body),
            (e) => {
              shadowCache.delete(key);
              json(res, 502, { error: (e as Error).message });
            }
          );
          return;
        }
        return json(res, 404, { error: "not found", routes: ["/events", "/stats", "/health", "/shadow/{authority}"] });
      }
    }
  });
}

const sse = (e: { id: string }) => `id: ${e.id}\ndata: ${JSON.stringify(e)}\n\n`;

/** bigint → string (atoms/lots), ±Infinity → 99999 (score of an underwater account, see planner SCORE_CAP). */
export const wireReplacer = (_k: string, v: unknown) =>
  typeof v === "bigint" ? v.toString() : typeof v === "number" && !Number.isFinite(v) ? 99_999 : v;

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body, wireReplacer));
}

function clampInt(v: string | null, min: number, max: number, def: number) {
  const n = Number(v);
  return Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : def;
}
