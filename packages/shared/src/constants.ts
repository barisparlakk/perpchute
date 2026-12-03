// Fill the TODOs during Day-1 spikes and record the source in docs/DECISIONS.md.

/** Phoenix Eternal program (mainnet). phoenix-rise 0.15.0 ix/src/constants.rs PROD_PHOENIX_PROGRAM_ID (D-005). */
export const PHOENIX_PROGRAM_ID = "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih";

/** Hawkeye read-only margin/liquidation views (from Phoenix docs). */
export const HAWKEYE_PROGRAM_ID = "RiSeVw3ZjNfsaXPRb4mgaqYaEEt41pNNJoDvVh7pgQj";

/** Ripcord Guard. TODO(A): replace after `anchor keys list`. */
export const RIPCORD_GUARD_PROGRAM_ID = "B2MAoFHCwkEp2jDWYENfZzYZQ8pD15aqyr3GMNp33vx8";

/** Native USDC on Solana mainnet (phoenix-rise ix/src/constants.rs USDC_MINT; fixed in D-007).
 *  Phoenix margin collateral is the Ember-wrapped Phoenix token, not USDC; bounty escrow stays plain USDC. */
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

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
