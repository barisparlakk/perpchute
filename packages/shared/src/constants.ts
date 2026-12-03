// Fill the TODOs during Day-1 spikes and record the source in docs/DECISIONS.md.

/** Phoenix Eternal program (mainnet). TODO(A): copy ETERNAL_PROGRAM_ID from @ellipsis-labs/rise / phoenix-rise. */
export const PHOENIX_PROGRAM_ID = "TODO";

/** Hawkeye read-only margin/liquidation views (from Phoenix docs). */
export const HAWKEYE_PROGRAM_ID = "RiSeVw3ZjNfsaXPRb4mgaqYaEEt41pNNJoDvVh7pgQj";

/** Ripcord Guard. TODO(A): replace after `anchor keys list`. */
export const RIPCORD_GUARD_PROGRAM_ID = "TODO";

/** Native USDC on Solana mainnet. [VERIFY] against the Rise SDK constants (Phoenix wraps USDC into its own
 *  token via the Ember program — escrow bounties stay in plain USDC). */
export const USDC_MINT = "EPjFWdw5AufGVvMjYtHBvrB3AY2Ds2LdNXTpbqWaZQsXS";

/** Phoenix order flag (phoenix-rise ix/src/types.rs). */
export const PHOENIX_FLAG_REDUCE_ONLY = 128;

export const PHOENIX_API_URL_DEFAULT = "https://perp-api.phoenix.trade"; // [VERIFY]

export const RISK_TIERS = [
  "Safe",
  "AtRisk",
  "Cancellable",
  "Liquidatable",
  "BackstopLiquidatable",
  "HighRisk",
] as const;
