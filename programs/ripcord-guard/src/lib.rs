//! Ripcord Guard — verified liquidation rescue for Phoenix perps (SPEC §5).
//!
//! The `Protection` PDA is the trader's Phoenix `position_authority` (D-101, D-104). Anyone may call
//! `rescue`; the Guard checks risk on-chain (Hawkeye CPI, D-102), places a reduce-only order as the
//! PDA, re-checks health and pays the rescuer a bounty from the owner's USDC escrow.
use anchor_lang::prelude::*;

pub mod constants;
pub mod error;
pub mod events;
pub mod health;
pub mod instructions;
pub mod rules;
pub mod state;

pub use constants::*;
pub use error::*;
pub use events::*;
pub use instructions::*;
pub use state::*;

declare_id!("B2MAoFHCwkEp2jDWYENfZzYZQ8pD15aqyr3GMNp33vx8");

#[program]
pub mod ripcord_guard {
    use super::*;

    pub fn initialize_config(
        ctx: Context<InitializeConfig>,
        min_cooldown_slots: u32,
        protocol_fee_bps: u16,
    ) -> Result<()> {
        instructions::config::handle_initialize_config(ctx, min_cooldown_slots, protocol_fee_bps)
    }

    pub fn set_paused(ctx: Context<SetPaused>, paused: bool) -> Result<()> {
        instructions::config::handle_set_paused(ctx, paused)
    }

    pub fn set_protocol_fee(ctx: Context<SetProtocolFee>, protocol_fee_bps: u16) -> Result<()> {
        instructions::config::handle_set_protocol_fee(ctx, protocol_fee_bps)
    }

    pub fn create_protection(
        ctx: Context<CreateProtection>,
        policy: Policy,
        pda_index: u8,
        subaccount_index: u8,
    ) -> Result<()> {
        instructions::protection::handle_create_protection(ctx, policy, pda_index, subaccount_index)
    }

    pub fn fund_escrow(ctx: Context<FundEscrow>, amount: u64) -> Result<()> {
        instructions::escrow::handle_fund_escrow(ctx, amount)
    }

    pub fn withdraw_escrow(ctx: Context<WithdrawEscrow>, amount: u64) -> Result<()> {
        instructions::escrow::handle_withdraw_escrow(ctx, amount)
    }

    pub fn update_policy(ctx: Context<OwnerOnly>, policy: Policy) -> Result<()> {
        instructions::protection::handle_update_policy(ctx, policy)
    }

    pub fn set_active(ctx: Context<OwnerOnly>, active: bool) -> Result<()> {
        instructions::protection::handle_set_active(ctx, active)
    }

    pub fn close_protection(ctx: Context<CloseProtection>) -> Result<()> {
        instructions::escrow::handle_close_protection(ctx)
    }

    pub fn rescue<'info>(
        ctx: Context<'info, Rescue<'info>>,
        params: RescueParams,
    ) -> Result<()> {
        instructions::rescue::handle_rescue(ctx, params)
    }
}
