use anchor_lang::prelude::*;

use crate::state::RescueKind;

/// Maps 1:1 to `RescueEvent` in `packages/shared/src/types.ts`
/// (protection, trader, rescuer, kind, symbol, sizeLots, preScore, postScore, preTier, postTier,
/// bountyUsdcAtoms, slot).
#[event]
pub struct RescueExecuted {
    pub protection: Pubkey,
    pub trader: Pubkey,
    pub rescuer: Pubkey,
    pub kind: RescueKind,
    pub symbol: [u8; 16],
    pub size_lots: u64,
    /// maintenance_margin × 1000 / effective_collateral (D-104).
    pub pre_score: u32,
    pub post_score: u32,
    /// Phoenix risk tier index (0 = Safe … 5 = HighRisk).
    pub pre_tier: u8,
    pub post_tier: u8,
    /// USDC atoms.
    pub bounty: u64,
    pub slot: u64,
}

#[event]
pub struct ProtectionCreated {
    pub protection: Pubkey,
    pub owner: Pubkey,
    pub trader: Pubkey,
    pub slot: u64,
}

/// Admin flipped the global kill switch (D-110).
#[event]
pub struct GuardPausedChanged {
    pub paused: bool,
    pub slot: u64,
}
