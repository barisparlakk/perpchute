import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RescueEvent } from "@ripcord/shared";
import { TelegramNotifier } from "../src/notifier/telegram";

const TOKEN = "123456:TEST-token-not-real-abcdefghijklmnop";
const WALLET = "3C9crEjgK5aBrH7wa6Z5K7BYkm6eNWmkyQabTmecXRyH";

function mockApi(updates: any[] = [], fail = false) {
  const sent: { method: string; body: any; url: string }[] = [];
  const fetchImpl = (async (url: string, init: any) => {
    const method = url.split("/").pop()!;
    const body = JSON.parse(init.body);
    sent.push({ method, body, url });
    if (fail) return new Response(JSON.stringify({ ok: false, description: "Unauthorized" }), { status: 401 });
    const result = method === "getUpdates" ? updates.splice(0) : { message_id: 1 };
    return new Response(JSON.stringify({ ok: true, result }), { status: 200 });
  }) as unknown as typeof fetch;
  return { sent, fetchImpl };
}

async function notifier(api: ReturnType<typeof mockApi>, extra: Partial<ConstructorParameters<typeof TelegramNotifier>[0]> = {}) {
  const dir = await mkdtemp(join(tmpdir(), "rip-tg-"));
  return { n: new TelegramNotifier({ token: TOKEN, broadcastChatId: null, subsPath: join(dir, "subs.json"), fetchImpl: api.fetchImpl, ...extra }), dir };
}

const event = (mode: RescueEvent["mode"]): RescueEvent => ({
  id: "e1", mode, trader: { authority: WALLET, pdaIndex: 0, subaccountIndex: 0 }, protection: "P", rescuer: "R",
  kind: "ReduceOnly", symbol: "SOL", sizeLots: "225", preScore: 870, postScore: 540, preTier: "Cancellable", postTier: "AtRisk",
  bountyUsdcAtoms: "210000", slot: 1, signature: mode === "fork" ? "5Mimm" + "x".repeat(80) : null, ts: 1,
});

test("telegram: /start <authority> subscribes (persisted), bad address refused, /stop removes", async () => {
  const api = mockApi([
    { update_id: 7, message: { chat: { id: 42 }, text: `/start ${WALLET}` } },
    { update_id: 8, message: { chat: { id: 43 }, text: "/start not-an-address" } },
  ]);
  const { n } = await notifier(api);
  assert.equal(await n.pollOnce(0), 2);
  assert.deepEqual(n.subscribers(WALLET), ["42"]);
  const replies = api.sent.filter((s) => s.method === "sendMessage");
  assert.match(replies[0].body.text, /Watching 3C9c…XRyH/);
  assert.match(replies[1].body.text, /does not look like a Solana address/);
  assert.equal(api.sent.filter((s) => s.method === "getUpdates").at(-1)!.body.offset, 0);
  await n.pollOnce(0);
  assert.equal(api.sent.filter((s) => s.method === "getUpdates").at(-1)!.body.offset, 9, "offset advances past handled updates");
  const saved = JSON.parse(await readFile((n as any).o.subsPath, "utf8"));
  assert.deepEqual(saved, { [WALLET]: ["42"] });
  await n.command("42", "/stop");
  assert.deepEqual(n.subscribers(WALLET), []);
});

test("telegram: rescue receipt has before/after + bounty; shadow is labelled and stays off the broadcast chat", async () => {
  const api = mockApi();
  const { n } = await notifier(api, { broadcastChatId: "-100" });
  await n.command("42", `/start ${WALLET}`);
  api.sent.length = 0;
  await n.rescued(event("fork"));
  assert.deepEqual(api.sent.map((s) => s.body.chat_id).sort(), ["-100", "42"]);
  assert.match(api.sent[0].body.text, /🪂 PerpChute pulled: closed 225 lots SOL\nscore 870 → 540 \(Cancellable → AtRisk\)\nbounty \$0\.21/);
  api.sent.length = 0;
  await n.rescued({ ...event("fork"), kind: "CancelRiskIncreasing", sizeLots: "0" });
  assert.match(api.sent.at(-1)!.body.text, /cancelled risk-increasing SOL orders \(position untouched\)/);
  api.sent.length = 0;
  await n.rescued(event("shadow"));
  assert.deepEqual(api.sent.map((s) => s.body.chat_id), ["42"]);
  assert.match(api.sent[0].body.text, /shadow simulation, nothing sent/);
  assert.doesNotMatch(api.sent[0].body.text, /bounty/);
});

test("telegram: AtRisk warns once per tier, again when worse or after the window; Safe resets", async () => {
  const api = mockApi();
  let now = 0;
  const { n } = await notifier(api, { broadcastChatId: "-100", atRiskRepeatMs: 1000, now: () => now });
  const info = { authority: WALLET, subaccountIndex: 0, score: 720, positions: ["SOL:1500"], planReason: null, shadow: false };
  assert.equal(await n.atRisk({ ...info, tier: "AtRisk" }), true);
  assert.equal(await n.atRisk({ ...info, tier: "AtRisk" }), false);
  assert.equal(await n.atRisk({ ...info, tier: "Cancellable" }), true, "worse tier warns again");
  now = 2000;
  assert.equal(await n.atRisk({ ...info, tier: "Cancellable" }), true, "repeat after window");
  assert.equal(await n.atRisk({ ...info, tier: "Safe" }), false);
  assert.equal(await n.atRisk({ ...info, tier: "AtRisk" }), true, "re-entering risk warns");
  api.sent.length = 0;
  await n.atRisk({ ...info, subaccountIndex: 1, tier: "AtRisk", shadow: true }, { broadcast: false });
  assert.equal(api.sent.length, 0, "shadow warnings never go to the broadcast chat");
});

test("telegram: the bot token never appears in errors or logs", async () => {
  const api = mockApi([], true);
  const logs: string[] = [];
  const { n } = await notifier(api, { log: (m, x) => logs.push(m + JSON.stringify(x)) });
  await n.send("42", "hi");
  await assert.rejects(n.pollOnce(0), (e: Error) => !e.message.includes(TOKEN) && /HTTP 401 Unauthorized/.test(e.message));
  assert.ok(logs.length === 1 && !logs[0].includes(TOKEN));
  const throwing = (async () => {
    throw new Error(`connect failed for https://api.telegram.org/bot${TOKEN}/sendMessage`);
  }) as unknown as typeof fetch;
  const { n: n2 } = await notifier({ sent: [], fetchImpl: throwing });
  await assert.rejects(n2.pollOnce(0), (e: Error) => !e.message.includes(TOKEN) && e.message.includes("<token>"));
});

test("config: placeholder/empty Telegram values turn the notifier off instead of failing", async () => {
  const { loadConfig } = await import("../src/config");
  const base = { MODE: "shadow" } as NodeJS.ProcessEnv;
  assert.equal(loadConfig({ ...base, TELEGRAM_BOT_TOKEN: "", TELEGRAM_CHAT_ID: "" }).telegram, null);
  const ph = loadConfig({ ...base, TELEGRAM_BOT_TOKEN: "changeme" });
  assert.equal(ph.telegram, null);
  assert.equal(ph.telegramTokenIgnored, true);
  const ok = loadConfig({ ...base, TELEGRAM_BOT_TOKEN: "123456789:AAbbccddeeffgghhiijjkkllmmnnooppqqr", TELEGRAM_CHAT_ID: "-1001" });
  assert.equal(ok.telegram?.broadcastChatId, "-1001");
});
