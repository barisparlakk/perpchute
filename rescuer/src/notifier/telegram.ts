/**
 * Telegram notifier (SPEC §6, M5): "⚠️ AtRisk" warnings and "🪂 Ripcord pulled" messages with before/after.
 * Plain Bot API over fetch (no SDK dependency, D-206). `/start <authority>` subscribes a chat to one trader,
 * `/stop` unsubscribes; TELEGRAM_CHAT_ID (optional) receives everything (demo channel).
 * The bot token is a secret: it is only ever part of the request URL and is redacted from every error.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { RescueEvent, RiskTier } from "@ripcord/shared";

export interface AtRiskInfo {
  authority: string;
  subaccountIndex: number;
  tier: RiskTier;
  score: number;
  positions: string[]; // "SOL:1500"
  planReason: string | null;
  shadow: boolean;
}

export interface TelegramOptions {
  token: string;
  broadcastChatId: string | null;
  subsPath: string;
  fetchImpl?: typeof fetch;
  /** Don't repeat an AtRisk warning for the same trader and tier within this window. */
  atRiskRepeatMs?: number;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
  now?: () => number;
}

const API = "https://api.telegram.org";
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const TIER_RANK: Record<RiskTier, number> = { Safe: 0, AtRisk: 1, Cancellable: 2, Liquidatable: 3, BackstopLiquidatable: 4, HighRisk: 5 };

export class TelegramNotifier {
  private subs = new Map<string, Set<string>>(); // authority → chat ids
  private lastWarn = new Map<string, { tier: RiskTier; at: number }>();
  private offset = 0;
  private f: typeof fetch;
  constructor(private o: TelegramOptions) {
    this.f = o.fetchImpl ?? fetch;
  }

  async load() {
    if (!existsSync(this.o.subsPath)) return 0;
    const raw = JSON.parse(await readFile(this.o.subsPath, "utf8")) as Record<string, string[]>;
    for (const [a, chats] of Object.entries(raw)) this.subs.set(a, new Set(chats));
    return this.subs.size;
  }

  // ---------------------------------------------------------------------------------------------- outgoing
  async rescued(e: RescueEvent) {
    const usd = (Number(e.bountyUsdcAtoms) / 1e6).toFixed(2);
    const head = e.mode === "shadow" ? "🧪 PerpChute would pull (shadow simulation, nothing sent)" : "🪂 PerpChute pulled";
    const text = [
      e.kind === "CancelRiskIncreasing" ? `${head}: cancelled risk-increasing ${e.symbol} orders (position untouched)` : `${head}: closed ${e.sizeLots} lots ${e.symbol}`,
      `score ${e.preScore} → ${e.postScore} (${e.preTier} → ${e.postTier})`,
      e.mode === "shadow" ? null : `bounty $${usd}`,
      `trader ${short(e.trader.authority)}/${e.trader.subaccountIndex}`,
      e.signature ? `tx ${short(e.signature)}` : null,
    ]
      .filter(Boolean)
      .join("\n");
    await this.broadcast(e.trader.authority, text, e.mode !== "shadow"); // shadow: the trader's own subscribers only
  }

  /** Warn once per trader when it enters a risk tier, again only if the tier worsens or after the repeat window. */
  async atRisk(i: AtRiskInfo, opts: { broadcast?: boolean } = {}) {
    if (i.tier === "Safe") {
      this.lastWarn.delete(i.authority + "/" + i.subaccountIndex);
      return false;
    }
    const k = i.authority + "/" + i.subaccountIndex;
    const now = (this.o.now ?? Date.now)();
    const prev = this.lastWarn.get(k);
    const repeat = this.o.atRiskRepeatMs ?? 10 * 60_000;
    if (prev && TIER_RANK[i.tier] <= TIER_RANK[prev.tier] && now - prev.at < repeat) return false;
    this.lastWarn.set(k, { tier: i.tier, at: now });
    const text = [
      `⚠️ ${i.tier}${i.shadow ? " (mainnet, shadow)" : ""}: ${short(i.authority)}/${i.subaccountIndex}`,
      `score ${Number.isFinite(i.score) ? Math.round(i.score) : "underwater"} (1000 ≈ liquidatable)`,
      i.positions.length ? `positions ${i.positions.join(", ")}` : null,
      i.planReason ? `plan: ${i.planReason}` : null,
    ]
      .filter(Boolean)
      .join("\n");
    await this.broadcast(i.authority, text, opts.broadcast ?? true);
    return true;
  }

  private async broadcast(authority: string, text: string, toBroadcastChat = true) {
    const chats = new Set(this.subs.get(authority) ?? []);
    if (this.o.broadcastChatId && toBroadcastChat) chats.add(this.o.broadcastChatId);
    for (const chat of chats) await this.send(chat, text);
  }

  async send(chatId: string, text: string) {
    try {
      await this.call("sendMessage", { chat_id: chatId, text, disable_web_page_preview: true });
    } catch (e) {
      this.o.log?.("telegram send failed", { chat: chatId, err: (e as Error).message });
    }
  }

  // ---------------------------------------------------------------------------------------------- incoming
  /** One long-poll round of getUpdates; handles /start <authority>, /stop, /help. Returns updates handled. */
  async pollOnce(timeoutSec = 25): Promise<number> {
    const updates = (await this.call("getUpdates", { offset: this.offset, timeout: timeoutSec, allowed_updates: ["message"] })) as any[];
    for (const u of updates) {
      this.offset = Math.max(this.offset, u.update_id + 1);
      const chat = u.message?.chat?.id;
      const text: string = u.message?.text ?? "";
      if (chat === undefined || !text.startsWith("/")) continue;
      await this.command(String(chat), text.trim());
    }
    return updates.length;
  }

  async runPolling(signal: AbortSignal) {
    while (!signal.aborted) {
      try {
        await this.pollOnce();
      } catch (e) {
        this.o.log?.("telegram poll failed", { err: (e as Error).message });
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  }

  async command(chat: string, text: string) {
    const [cmd, arg] = text.split(/\s+/, 2);
    const name = cmd.replace(/@.*$/, "").toLowerCase();
    if (name === "/start") {
      if (!arg) return this.send(chat, "🪂 PerpChute: send /start <your Phoenix wallet address> to get AtRisk warnings and rescue receipts. /stop to unsubscribe.");
      if (!BASE58.test(arg)) return this.send(chat, "That does not look like a Solana address. Usage: /start <wallet address>");
      const set = this.subs.get(arg) ?? new Set<string>();
      set.add(chat);
      this.subs.set(arg, set);
      await this.save();
      return this.send(chat, `✅ Watching ${short(arg)}. You'll get a warning when it is at risk and a receipt when PerpChute rescues it.`);
    }
    if (name === "/stop") {
      let n = 0;
      for (const [a, set] of this.subs) if (set.delete(chat)) (n++, set.size || this.subs.delete(a));
      await this.save();
      return this.send(chat, n ? `Stopped ${n} subscription(s).` : "No subscriptions in this chat.");
    }
    if (name === "/help") return this.send(chat, "/start <wallet> subscribe · /stop unsubscribe");
  }

  subscribers(authority: string): string[] {
    return [...(this.subs.get(authority) ?? [])];
  }

  private async save() {
    await mkdir(dirname(this.o.subsPath), { recursive: true });
    const obj = Object.fromEntries([...this.subs].map(([a, s]) => [a, [...s]]));
    await writeFile(this.o.subsPath, JSON.stringify(obj, null, 2));
  }

  private async call(method: string, body: unknown): Promise<unknown> {
    let res: Response;
    try {
      res = await this.f(`${API}/bot${this.o.token}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(method === "getUpdates" ? 40_000 : 10_000),
      });
    } catch (e) {
      throw new Error(this.redact(`${method}: ${(e as Error).message}`));
    }
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: unknown; description?: string };
    if (!res.ok || !j.ok) throw new Error(this.redact(`${method}: HTTP ${res.status} ${j.description ?? ""}`.trim()));
    return j.result;
  }

  private redact(s: string) {
    return s.split(this.o.token).join("<token>");
  }
}

const short = (s: string) => (s.length > 12 ? `${s.slice(0, 4)}…${s.slice(-4)}` : s);
