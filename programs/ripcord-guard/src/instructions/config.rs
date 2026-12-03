use anchor_lang::prelude::*;
use anchor_lang::solana_program::bpf_loader_upgradeable;
use anchor_spl::token::Mint;

use crate::constants::{CONFIG_SEED, MAX_PROTOCOL_FEE_BPS};
use crate::events::{GuardPausedChanged, ProtocolFeeChanged};
use crate::error::RipcordError;
use crate::state::Config;

/// Only the program's upgrade authority may create the singleton Config (D-110): otherwise the
/// first caller after a deploy would pick the admin and the bounty mint.
#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    /// CHECK: the Guard's own ProgramData (upgradeable loader PDA of the program ID); its
    /// upgrade authority must be `admin`. Parsed by hand in `upgrade_authority` (no bincode).
    #[account(
        seeds = [crate::ID.as_ref()],
        bump,
        seeds::program = bpf_loader_upgradeable::ID,
        owner = bpf_loader_upgradeable::ID @ RipcordError::NotUpgradeAuthority,
    )]
    pub program_data: UncheckedAccount<'info>,
    #[account(
        init,
        payer = admin,
        space = 8 + Config::INIT_SPACE,
        seeds = [CONFIG_SEED],
        bump
    )]
    pub config: Account<'info, Config>,
    /// Bounty token (USDC on the fork).
    pub usdc_mint: Account<'info, Mint>,
    pub system_program: Program<'info, System>,
}

/// `UpgradeableLoaderState::ProgramData { slot: u64, upgrade_authority_address: Option<Pubkey> }`:
/// u32 tag 3 @0, slot @4, option tag @12, authority @13..45. `None` for an immutable program.
pub fn upgrade_authority(data: &[u8]) -> Result<Option<Pubkey>> {
    require!(data.len() >= 45, RipcordError::NotUpgradeAuthority);
    require!(data[0..4] == 3u32.to_le_bytes(), RipcordError::NotUpgradeAuthority);
    match data[12] {
        0 => Ok(None),
        1 => Ok(Some(Pubkey::new_from_array(
            data[13..45].try_into().map_err(|_| error!(RipcordError::NotUpgradeAuthority))?,
        ))),
        _ => err!(RipcordError::NotUpgradeAuthority),
    }
}

pub fn handle_initialize_config(
    ctx: Context<InitializeConfig>,
    min_cooldown_slots: u32,
    protocol_fee_bps: u16,
) -> Result<()> {
    let authority = upgrade_authority(&ctx.accounts.program_data.try_borrow_data()?)?;
    require!(
        authority == Some(ctx.accounts.admin.key()),
        RipcordError::NotUpgradeAuthority
    );
    require!(protocol_fee_bps <= MAX_PROTOCOL_FEE_BPS, RipcordError::ProtocolFeeTooHigh);
    let config = &mut ctx.accounts.config;
    config.admin = ctx.accounts.admin.key();
    config.paused = false;
    config.min_cooldown_slots = min_cooldown_slots;
    config.protocol_fee_bps = protocol_fee_bps;
    config.usdc_mint = ctx.accounts.usdc_mint.key();
    config.bump = ctx.bumps.config;
    Ok(())
}

/// Admin kill switch (D-110). Only stops `rescue`; owner instructions ignore it (I6).
#[derive(Accounts)]
pub struct SetPaused<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ RipcordError::NotAdmin)]
    pub config: Account<'info, Config>,
}

pub fn handle_set_paused(ctx: Context<SetPaused>, paused: bool) -> Result<()> {
    ctx.accounts.config.paused = paused;
    emit!(GuardPausedChanged { paused, slot: Clock::get()?.slot });
    Ok(())
}

/// Admin sets the protocol fee: a share of every bounty, paid to the admin's USDC ATA (D-112).
/// Capped at `MAX_PROTOCOL_FEE_BPS`; the owner's cost per rescue does not change.
#[derive(Accounts)]
pub struct SetProtocolFee<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ RipcordError::NotAdmin)]
    pub config: Account<'info, Config>,
}

pub fn handle_set_protocol_fee(ctx: Context<SetProtocolFee>, protocol_fee_bps: u16) -> Result<()> {
    require!(protocol_fee_bps <= MAX_PROTOCOL_FEE_BPS, RipcordError::ProtocolFeeTooHigh);
    ctx.accounts.config.protocol_fee_bps = protocol_fee_bps;
    emit!(ProtocolFeeChanged { protocol_fee_bps, slot: Clock::get()?.slot });
    Ok(())
}
