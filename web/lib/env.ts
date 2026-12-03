// Server + client env access. Only NEXT_PUBLIC_* values reach the browser.
// Do NOT set NEXT_PUBLIC_SOLANA_RPC_URL: @ellipsis-labs/rise auto-reads it and would leak the RPC key.

export type Network = "fork" | "mainnet";

export const USE_FIXTURES = process.env.NEXT_PUBLIC_USE_FIXTURES === "1";

export const DEFAULT_NETWORK: Network =
  process.env.NEXT_PUBLIC_DEFAULT_NETWORK === "fork" ? "fork" : "mainnet";

/** Server-only. Mainnet RPC (Helius free tier). Never expose to the client. */
export function serverRpcUrl(network: Network): string | undefined {
  if (network === "fork") return process.env.RPC_URL_FORK || "http://127.0.0.1:8899";
  return process.env.RPC_URL_MAINNET || process.env.RPC_URL || undefined;
}

export function phoenixApiUrl(): string {
  return process.env.PHOENIX_API_URL || "https://perp-api.phoenix.trade";
}
