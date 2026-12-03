use anchor_lang::prelude::*;
use anchor_spl::token::{self, CloseAccount, Mint, Token, TokenAccount, Transfer};

use crate::constants::PROTECTION_SEED;
use crate::error::RipcordError;
use crate::state::Protection;

#[derive(Accounts)]
pub struct FundEscrow<'info> {
    pub owner: Signer<'info>,
    #[account(
        has_one = owner,
        seeds = [PROTECTION_SEED, owner.key().as_ref(), protection.trader.as_ref()],
        bump = protection.bump
    )]
    pub protection: Account<'info, Protection>,
    pub usdc_mint: Account<'info, Mint>,
    #[account(mut, token::mint = usdc_mint, token::authority = owner)]
    pub owner_usdc: Account<'info, TokenAccount>,
    #[account(mut, associated_token::mint = usdc_mint, associated_token::authority = protection)]
    pub escrow: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

pub fn handle_fund_escrow(ctx: Context<FundEscrow>, amount: u64) -> Result<()> {
    require!(amount > 0, RipcordError::InvalidAmount);
    token::transfer(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.owner_usdc.to_account_info(),
                to: ctx.accounts.escrow.to_account_info(),
                authority: ctx.accounts.owner.to_account_info(),
            },
        ),
        amount,
    )
}

#[derive(Accounts)]
pub struct WithdrawEscrow<'info> {
    pub owner: Signer<'info>,
    #[account(
        has_one = owner,
        seeds = [PROTECTION_SEED, owner.key().as_ref(), protection.trader.as_ref()],
        bump = protection.bump
    )]
    pub protection: Account<'info, Protection>,
    pub usdc_mint: Account<'info, Mint>,
    #[account(mut, token::mint = usdc_mint, token::authority = owner)]
    pub owner_usdc: Account<'info, TokenAccount>,
    #[account(mut, associated_token::mint = usdc_mint, associated_token::authority = protection)]
    pub escrow: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

pub fn handle_withdraw_escrow(ctx: Context<WithdrawEscrow>, amount: u64) -> Result<()> {
    require!(amount > 0, RipcordError::InvalidAmount);
    require!(
        amount <= ctx.accounts.escrow.amount,
        RipcordError::InsufficientEscrow
    );
    let p = &ctx.accounts.protection;
    let seeds: &[&[u8]] = &[PROTECTION_SEED, p.owner.as_ref(), p.trader.as_ref(), &[p.bump]];
    token::transfer(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.escrow.to_account_info(),
                to: ctx.accounts.owner_usdc.to_account_info(),
                authority: ctx.accounts.protection.to_account_info(),
            },
            &[seeds],
        ),
        amount,
    )
}

/// Returns the whole escrow + rent to the owner. The web app bundles Phoenix
/// `DelegateTrader(new_position_authority = owner)` in the same tx to take authority back.
#[derive(Accounts)]
pub struct CloseProtection<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(
        mut,
        close = owner,
        has_one = owner,
        seeds = [PROTECTION_SEED, owner.key().as_ref(), protection.trader.as_ref()],
        bump = protection.bump
    )]
    pub protection: Account<'info, Protection>,
    pub usdc_mint: Account<'info, Mint>,
    #[account(mut, token::mint = usdc_mint, token::authority = owner)]
    pub owner_usdc: Account<'info, TokenAccount>,
    #[account(mut, associated_token::mint = usdc_mint, associated_token::authority = protection)]
    pub escrow: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

/// Works in every state, paused or not (I6).
pub fn handle_close_protection(ctx: Context<CloseProtection>) -> Result<()> {
    let p = &ctx.accounts.protection;
    let seeds: &[&[u8]] = &[PROTECTION_SEED, p.owner.as_ref(), p.trader.as_ref(), &[p.bump]];
    let balance = ctx.accounts.escrow.amount;
    if balance > 0 {
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.escrow.to_account_info(),
                    to: ctx.accounts.owner_usdc.to_account_info(),
                    authority: ctx.accounts.protection.to_account_info(),
                },
                &[seeds],
            ),
            balance,
        )?;
    }
    token::close_account(CpiContext::new_with_signer(
        ctx.accounts.token_program.key(),
        CloseAccount {
            account: ctx.accounts.escrow.to_account_info(),
            destination: ctx.accounts.owner.to_account_info(),
            authority: ctx.accounts.protection.to_account_info(),
        },
        &[seeds],
    ))
}
