use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token, TokenAccount};

use crate::constants::{
    CONFIG_SEED, HAWKEYE_PROGRAM_ID, PHOENIX_GLOBAL_CONFIGURATION, PHOENIX_LOG_AUTHORITY,
    PHOENIX_PROGRAM_ID, PROTECTION_SEED,
};
use crate::error::RipcordError;
use crate::state::{Config, Mode, Protection, RescueParams};

/// Permissionless. Account order is the contract for the rescuer (Agent B).
/// `remaining_accounts` = Phoenix `global_trader_index` accounts, then `active_trader_buffer`
/// accounts (all writable), with the counts in `RescueParams`.
#[derive(Accounts)]
pub struct Rescue<'info> {
    #[account(mut)]
    pub rescuer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    /// Phoenix position authority and CPI signer. Writable: Phoenix marks it writable (D-005).
    #[account(
        mut,
        seeds = [PROTECTION_SEED, protection.owner.as_ref(), protection.trader.as_ref()],
        bump = protection.bump
    )]
    pub protection: Box<Account<'info, Protection>>,
    /// CHECK: Phoenix trader account; bound to the Protection (I2).
    #[account(mut, address = protection.trader)]
    pub trader: UncheckedAccount<'info>,
    #[account(mut, associated_token::mint = usdc_mint, associated_token::authority = protection)]
    pub escrow: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = usdc_mint)]
    pub rescuer_usdc: Box<Account<'info, TokenAccount>>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    /// CHECK: address-checked.
    #[account(address = PHOENIX_PROGRAM_ID)]
    pub phoenix_program: UncheckedAccount<'info>,
    /// CHECK: address-checked.
    #[account(address = HAWKEYE_PROGRAM_ID)]
    pub hawkeye_program: UncheckedAccount<'info>,
    /// CHECK: address-checked.
    #[account(address = PHOENIX_LOG_AUTHORITY)]
    pub phoenix_log_authority: UncheckedAccount<'info>,
    /// CHECK: address-checked.
    #[account(mut, address = PHOENIX_GLOBAL_CONFIGURATION)]
    pub phoenix_global_config: UncheckedAccount<'info>,
    /// CHECK: Phoenix-owned; Phoenix validates it in the CPI.
    #[account(mut, owner = PHOENIX_PROGRAM_ID)]
    pub perp_asset_map: UncheckedAccount<'info>,
    /// CHECK: Phoenix-owned market orderbook; Phoenix validates it in the CPI.
    #[account(mut, owner = PHOENIX_PROGRAM_ID)]
    pub orderbook: UncheckedAccount<'info>,
    /// CHECK: Phoenix-owned spline collection; Phoenix validates it in the CPI.
    #[account(mut, owner = PHOENIX_PROGRAM_ID)]
    pub spline_collection: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

pub fn handle_rescue<'info>(
    ctx: Context<'info, Rescue<'info>>,
    params: RescueParams,
) -> Result<()> {
    let config = &ctx.accounts.config;
    let protection = &ctx.accounts.protection;
    require!(!config.paused, RipcordError::GuardPaused);
    require!(protection.active, RipcordError::ProtectionInactive);
    require!(
        protection.policy.mode != Mode::Paused,
        RipcordError::ProtectionInactive
    );

    let now = Clock::get()?.slot;
    let cooldown = u64::from(
        protection
            .policy
            .cooldown_slots
            .max(config.min_cooldown_slots),
    );
    if protection.rescues > 0 {
        let elapsed = now
            .checked_sub(protection.last_rescue_slot)
            .ok_or(RipcordError::MathOverflow)?;
        require!(elapsed >= cooldown, RipcordError::CooldownActive);
    }

    let expected = usize::from(params.global_trader_index_count)
        .checked_add(usize::from(params.active_trader_buffer_count))
        .ok_or(RipcordError::MathOverflow)?;
    require!(
        ctx.remaining_accounts.len() == expected,
        RipcordError::InvalidRemainingAccounts
    );

    // INTEGRATION(M2): read_health (Hawkeye CPI) → require trigger → validate size/side/slippage →
    // CPI PlaceMarketOrderDelegated(ReduceOnly) signed by the Protection PDA → read_health →
    // require improvement → pay bounty → update counters → emit RescueExecuted.
    err!(RipcordError::NotImplemented)
}
