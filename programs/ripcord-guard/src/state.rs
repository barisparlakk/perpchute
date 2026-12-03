use anchor_lang::prelude::*;

use crate::constants::bounds;
use crate::error::RipcordError;

/// PDA `["config"]`.
#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    /// Global kill switch (admin).
    pub paused: bool,
    /// Floor for every policy's cooldown.
    pub min_cooldown_slots: u32,
    /// 0 for the hackathon; exists for the business model.
    pub protocol_fee_bps: u16,
    pub usdc_mint: Pubkey,
    pub bump: u8,
}

/// PDA `["protection", owner, trader]`. Also the trader's Phoenix `position_authority`.
#[account]
#[derive(InitSpace)]
pub struct Protection {
    /// Phoenix authority (the trader's wallet).
    pub owner: Pubkey,
    /// Phoenix trader PDA being protected.
    pub trader: Pubkey,
    pub pda_index: u8,
    pub subaccount_index: u8,
    pub policy: Policy,
    pub active: bool,
    pub last_rescue_slot: u64,
    /// Start of the rolling window for `max_total_bps`.
    pub window_start_slot: u64,
    pub window_reduced_bps: u16,
    pub rescues: u32,
    /// Quote atoms.
    pub total_reduced_notional: u64,
    /// USDC atoms.
    pub total_bounty_paid: u64,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq, InitSpace)]
pub enum Mode {
    Auto,
    Ladder,
    Paused,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq, InitSpace)]
pub struct LadderRung {
    pub symbol: [u8; 16],
    pub trigger_price: u64,
    pub reduce_bps: u16,
    pub is_long: bool,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq, InitSpace)]
pub struct Policy {
    pub mode: Mode,
    /// e.g. 800 (1000 ≈ liquidatable).
    pub trigger_score: u16,
    /// e.g. 600. Rescue aims below this.
    pub target_score: u16,
    /// post_score must be <= pre_score - this.
    pub min_improvement: u16,
    /// Max fraction of a position closed per rescue (2500 = 25%).
    pub max_step_bps: u16,
    /// Max fraction closed per window.
    pub max_total_bps: u16,
    pub cooldown_slots: u32,
    /// Limit price band vs mark (100 = 1%).
    pub max_slippage_bps: u16,
    /// USDC atoms.
    pub bounty_base: u64,
    /// Of notional reduced.
    pub bounty_bps: u16,
    /// USDC atoms per rescue.
    pub bounty_cap: u64,
    /// Only for `Mode::Ladder` (SPEC §5.4 Plan C).
    pub ladder: [LadderRung; 4],
}

fn within<T: PartialOrd>(v: T, (lo, hi): (T, T)) -> bool {
    v >= lo && v <= hi
}

impl Policy {
    pub fn validate(&self) -> Result<()> {
        require!(
            within(self.trigger_score, bounds::TRIGGER_SCORE)
                && within(self.target_score, bounds::TARGET_SCORE)
                && within(self.min_improvement, bounds::MIN_IMPROVEMENT)
                && within(self.max_step_bps, bounds::MAX_STEP_BPS)
                && within(self.max_total_bps, bounds::MAX_TOTAL_BPS)
                && within(self.cooldown_slots, bounds::COOLDOWN_SLOTS)
                && within(self.max_slippage_bps, bounds::MAX_SLIPPAGE_BPS)
                && within(self.bounty_bps, bounds::BOUNTY_BPS)
                && self.max_total_bps >= self.max_step_bps
                && self.bounty_base <= self.bounty_cap,
            RipcordError::PolicyOutOfBounds
        );
        require!(
            self.target_score < self.trigger_score,
            RipcordError::TargetNotBelowTrigger
        );
        for rung in self.ladder.iter() {
            require!(
                rung.reduce_bps as u64 <= crate::constants::BPS_DENOMINATOR,
                RipcordError::PolicyOutOfBounds
            );
        }
        Ok(())
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq, InitSpace)]
pub enum RescueKind {
    CancelRiskIncreasing,
    ReduceOnly,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug, PartialEq, Eq)]
pub struct RescueParams {
    pub kind: RescueKind,
    pub symbol: [u8; 16],
    /// For `ReduceOnly`.
    pub size_lots: u64,
    /// Worst acceptable price (ticks).
    pub limit_price: u64,
    /// Phoenix `global_trader_index` accounts at the start of `remaining_accounts`.
    pub global_trader_index_count: u8,
    /// Phoenix `active_trader_buffer` accounts after them.
    pub active_trader_buffer_count: u8,
}
