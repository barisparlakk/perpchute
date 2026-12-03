import { createServer, type Server, type ServerResponse } from "node:http";
import type { EventStore } from "./store";

export interface ServerInfo {
  mode: string;
  startedAt: number;
  lastTickAt: () => number | null;
  watched: () => number;
}

const HEARTBEAT_MS = 15_000;
const REPLAY_ON_CONNECT = 50;

/**
 * GET /events  → SSE stream of RescueEvent (`data: <json>`), replaying the last 50 first.
 *                `?format=json&limit=N` returns a JSON array instead (for non-SSE clients / tests).
 * GET /stats   → RescuerStats[]
 * GET /health  → { ok, mode, startedAt, lastTickAt, watched }
 */
export function createEventServer(store: EventStore, info: ServerInfo): Server {
  return createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    res.setHeader("access-control-allow-origin", "*");
    if (req.method === "OPTIONS") return void res.writeHead(204).end();
    if (req.method !== "GET") return json(res, 405, { error: "method not allowed" });

    switch (url.pathname) {
      case "/health":
        return json(res, 200, { ok: true, mode: info.mode, startedAt: info.startedAt, lastTickAt: info.lastTickAt(), watched: info.watched() });
      case "/stats":
        return json(res, 200, store.stats());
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
      default:
        return json(res, 404, { error: "not found", routes: ["/events", "/stats", "/health"] });
    }
  });
}

const sse = (e: { id: string }) => `id: ${e.id}\ndata: ${JSON.stringify(e)}\n\n`;

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

function clampInt(v: string | null, min: number, max: number, def: number) {
  const n = Number(v);
  return Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : def;
}
