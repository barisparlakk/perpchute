use anchor_lang::prelude::*;

pub const CONFIG_SEED: &[u8] = b"config";
pub const PROTECTION_SEED: &[u8] = b"protection";

/// Phoenix Eternal (mainnet; also on the local fork). phoenix-rise 0.15.0 `PROD_PHOENIX_PROGRAM_ID` (D-101).
pub const PHOENIX_PROGRAM_ID: Pubkey =
    Pubkey::from_str_const("EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih");
/// Phoenix log authority (mainnet). phoenix-rise `PROD_PHOENIX_LOG_AUTHORITY`.
pub const PHOENIX_LOG_AUTHORITY: Pubkey =
    Pubkey::from_str_const("GdxfTLSsdSY37G6fZoYtdGDSfgFnbT2EmRpuePZxWShS");
/// Phoenix global configuration (mainnet). phoenix-rise `PROD_PHOENIX_GLOBAL_CONFIGURATION`.
pub const PHOENIX_GLOBAL_CONFIGURATION: Pubkey =
    Pubkey::from_str_const("2zskx2iyCvb6Stg7RBZkt1f6MrF4dpYtMG3yMvKwqtUZ");
/// Hawkeye read-only margin views (D-102).
pub const HAWKEYE_PROGRAM_ID: Pubkey =
    Pubkey::from_str_const("RiSeVw3ZjNfsaXPRb4mgaqYaEEt41pNNJoDvVh7pgQj");

/// Phoenix trader PDA seed: `["trader", authority, [pda_index, subaccount_index]]` (D-104).
pub const PHOENIX_TRADER_SEED: &[u8] = b"trader";

/// Phoenix order flag `ReduceOnly` (phoenix-rise ix/src/types.rs).
pub const PHOENIX_FLAG_REDUCE_ONLY: u8 = 128;

pub const BPS_DENOMINATOR: u64 = 10_000;
/// Rolling window for `max_total_bps` (~24h at 400ms slots).
pub const WINDOW_SLOTS: u64 = 216_000;

/// Policy bounds. Must match `packages/shared/src/policy.ts` `POLICY_BOUNDS`.
pub mod bounds {
    pub const TRIGGER_SCORE: (u16, u16) = (300, 980);
    pub const TARGET_SCORE: (u16, u16) = (100, 950);
    pub const MIN_IMPROVEMENT: (u16, u16) = (10, 500);
    pub const MAX_STEP_BPS: (u16, u16) = (500, 5000);
    pub const MAX_TOTAL_BPS: (u16, u16) = (500, 10_000);
    pub const COOLDOWN_SLOTS: (u32, u32) = (5, 10_000);
    pub const MAX_SLIPPAGE_BPS: (u16, u16) = (10, 500);
    pub const BOUNTY_BPS: (u16, u16) = (0, 100);
}

/// Protocol fee ceiling: at most 20% of each bounty goes to the treasury (D-112). Not a policy bound:
/// it bounds the admin, not the owner, so it does not live in `POLICY_BOUNDS`.
pub const MAX_PROTOCOL_FEE_BPS: u16 = 2_000;
