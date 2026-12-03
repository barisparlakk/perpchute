use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{Mint, Token, TokenAccount};

use crate::constants::{CONFIG_SEED, PHOENIX_PROGRAM_ID, PHOENIX_TRADER_SEED, PROTECTION_SEED};
use crate::error::RipcordError;
use crate::events::ProtectionCreated;
use crate::state::{Config, Policy, Protection};

/// Phoenix trader PDA for `owner` + indices (D-104).
pub fn phoenix_trader_address(owner: &Pubkey, pda_index: u8, subaccount_index: u8) -> Pubkey {
    Pubkey::find_program_address(
        &[PHOENIX_TRADER_SEED, owner.as_ref(), &[pda_index, subaccount_index]],
        &PHOENIX_PROGRAM_ID,
    )
    .0
}

#[derive(Accounts)]
#[instruction(policy: Policy, pda_index: u8, subaccount_index: u8)]
pub struct CreateProtection<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    /// CHECK: Phoenix trader PDA; address checked against owner + indices in the handler.
    pub trader: UncheckedAccount<'info>,
    #[account(
        init,
        payer = owner,
        space = 8 + Protection::INIT_SPACE,
        seeds = [PROTECTION_SEED, owner.key().as_ref(), trader.key().as_ref()],
        bump
    )]
    pub protection: Account<'info, Protection>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Account<'info, Mint>,
    /// Bounty budget: USDC ATA owned by the Protection PDA. `init_if_needed`: ATA creation is
    /// permissionless, so a pre-created (or leftover) ATA must not block `create_protection`.
    #[account(
        init_if_needed,
        payer = owner,
        associated_token::mint = usdc_mint,
        associated_token::authority = protection,
    )]
    pub escrow: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub fn handle_create_protection(
    ctx: Context<CreateProtection>,
    policy: Policy,
    pda_index: u8,
    subaccount_index: u8,
) -> Result<()> {
    policy.validate()?;
    let owner = ctx.accounts.owner.key();
    let trader = ctx.accounts.trader.key();
    require_keys_eq!(
        trader,
        phoenix_trader_address(&owner, pda_index, subaccount_index),
        RipcordError::TraderMismatch
    );

    let p = &mut ctx.accounts.protection;
    p.owner = owner;
    p.trader = trader;
    p.pda_index = pda_index;
    p.subaccount_index = subaccount_index;
    p.policy = policy;
    p.active = true;
    p.last_rescue_slot = 0;
    p.window_start_slot = 0;
    p.window_reduced_bps = 0;
    p.rescues = 0;
    p.total_reduced_notional = 0;
    p.total_bounty_paid = 0;
    p.bump = ctx.bumps.protection;

    emit!(ProtectionCreated {
        protection: p.key(),
        owner,
        trader,
        slot: Clock::get()?.slot,
    });
    Ok(())
}

/// Owner-signed changes that touch only the Protection account.
#[derive(Accounts)]
pub struct OwnerOnly<'info> {
    pub owner: Signer<'info>,
    #[account(
        mut,
        has_one = owner,
        seeds = [PROTECTION_SEED, owner.key().as_ref(), protection.trader.as_ref()],
        bump = protection.bump
    )]
    pub protection: Account<'info, Protection>,
}

pub fn handle_update_policy(ctx: Context<OwnerOnly>, policy: Policy) -> Result<()> {
    policy.validate()?;
    ctx.accounts.protection.policy = policy;
    Ok(())
}

/// Always allowed, in every state (I6).
pub fn handle_set_active(ctx: Context<OwnerOnly>, active: bool) -> Result<()> {
    ctx.accounts.protection.active = active;
    Ok(())
}
