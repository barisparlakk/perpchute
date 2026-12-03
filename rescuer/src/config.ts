import { z } from "zod";
import { PHOENIX_API_URL_DEFAULT, type PresetName } from "@ripcord/shared";

export const MODES = ["fork", "shadow", "replay"] as const;
export type Mode = (typeof MODES)[number];

const PUBLIC_MAINNET_RPC = "https://api.mainnet-beta.solana.com";
const FORK_RPC = "http://127.0.0.1:8899";

const EnvSchema = z.object({
  MODE: z.enum(MODES).default("shadow"),
  RPC_URL: z.string().url().optional(),
  RPC_URL_MAINNET: z.string().url().optional(),
  RPC_URL_FORK: z.string().url().optional(),
  RISK_API_URL: z.string().url().optional(),
  PHOENIX_API_URL: z.string().url().default(PHOENIX_API_URL_DEFAULT),
  RESCUER_PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  RESCUER_POLL_MS: z.coerce.number().int().min(250).default(5000),
  RESCUER_PRESET: z.enum(["conservative", "balanced", "aggressive"]).default("balanced"),
  RESCUER_WATCHLIST: z.string().optional(), // path to JSON: TraderRef[]
  RESCUER_FORK_SYMBOLS: z.string().default("SOL"), // fork mode: markets to read per trader
  RESCUER_EVENTS_PATH: z.string().default("data/events.jsonl"),
  RESCUER_SHADOW_TOP_N: z.coerce.number().int().min(1).max(200).default(10),
  /** Shadow demo only: plan/simulate above this score instead of the preset trigger (mainnet rarely has 800+). */
  RESCUER_SHADOW_TRIGGER: z.coerce.number().int().min(1).max(5000).optional(),
  LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error"]).default("info"),
  /** Telegram (M5): bot token from @BotFather (secret: never logged). Unset → notifier off. */
  TELEGRAM_BOT_TOKEN: z.string().optional(), // validated below: a placeholder/empty value turns the notifier off
  /** Optional chat that receives every event (demo channel); others subscribe with /start <authority>. */
  TELEGRAM_CHAT_ID: z.preprocess((v) => (v === "" ? undefined : v), z.string().regex(/^-?\d+$/).optional()),
  RESCUER_TELEGRAM_SUBS: z.string().default("data/telegram-subs.json"),
});

export interface Config {
  mode: Mode;
  rpcUrl: string;
  riskApiUrl: string | null;
  phoenixApiUrl: string;
  port: number;
  pollMs: number;
  preset: PresetName;
  watchlistPath: string | null;
  forkSymbols: string[];
  eventsPath: string;
  shadowTopN: number;
  shadowTrigger: number | null;
  logLevel: string;
  telegram: { token: string; broadcastChatId: string | null; subsPath: string } | null;
  /** TELEGRAM_BOT_TOKEN was set but does not look like a bot token (value never echoed). */
  telegramTokenIgnored: boolean;
}

/** BotFather tokens look like "123456789:AA…" (35 chars after the colon). */
const BOT_TOKEN = /^\d{5,}:[A-Za-z0-9_-]{30,}$/;

/** Parse env (+ CLI overrides). Throws a readable error on bad config. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env, overrides: Partial<Record<string, string>> = {}): Config {
  const parsed = EnvSchema.safeParse({ ...env, ...overrides });
  if (!parsed.success) {
    throw new Error(`invalid rescuer config:\n${parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n")}`);
  }
  const e = parsed.data;
  const rpcUrl =
    e.MODE === "fork"
      ? e.RPC_URL_FORK ?? FORK_RPC
      : e.RPC_URL_MAINNET ?? e.RPC_URL ?? PUBLIC_MAINNET_RPC;
  if (e.MODE === "fork" && !isLocalUrl(rpcUrl)) {
    throw new Error(`fork mode requires a local RPC (got host ${new URL(rpcUrl).host})`);
  }
  return {
    mode: e.MODE,
    rpcUrl,
    riskApiUrl: e.RISK_API_URL ?? null,
    phoenixApiUrl: e.PHOENIX_API_URL,
    port: e.RESCUER_PORT,
    pollMs: e.RESCUER_POLL_MS,
    preset: e.RESCUER_PRESET,
    watchlistPath: e.RESCUER_WATCHLIST ?? null,
    forkSymbols: e.RESCUER_FORK_SYMBOLS.split(",").map((s) => s.trim()).filter(Boolean),
    eventsPath: e.RESCUER_EVENTS_PATH,
    shadowTopN: e.RESCUER_SHADOW_TOP_N,
    shadowTrigger: e.RESCUER_SHADOW_TRIGGER ?? null,
    logLevel: e.LOG_LEVEL,
    telegram:
      e.TELEGRAM_BOT_TOKEN && BOT_TOKEN.test(e.TELEGRAM_BOT_TOKEN)
        ? { token: e.TELEGRAM_BOT_TOKEN, broadcastChatId: e.TELEGRAM_CHAT_ID ?? null, subsPath: e.RESCUER_TELEGRAM_SUBS }
        : null,
    telegramTokenIgnored: Boolean(e.TELEGRAM_BOT_TOKEN) && !BOT_TOKEN.test(e.TELEGRAM_BOT_TOKEN ?? ""),
  };
}

export function isLocalUrl(url: string): boolean {
  const host = new URL(url).hostname;
  return host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1";
}

/** RPC URLs carry API keys (Helius). Never log the full URL. */
export function redactUrl(url: string): string {
  const u = new URL(url);
  return isLocalUrl(url) ? `${u.protocol}//${u.host}` : `${u.protocol}//${u.host}/…`;
}
