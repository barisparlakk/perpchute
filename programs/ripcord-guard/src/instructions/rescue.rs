use anchor_lang::prelude::*;
use anchor_spl::associated_token::get_associated_token_address;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};

use crate::constants::{
    CONFIG_SEED, HAWKEYE_PROGRAM_ID, PHOENIX_GLOBAL_CONFIGURATION, PHOENIX_LOG_AUTHORITY,
    PHOENIX_PROGRAM_ID, PROTECTION_SEED, WINDOW_SLOTS,
};
use crate::events::RescueExecuted;
use crate::health::{orderbook_asset, HawkeyeReader, HealthReader, PhoenixAccounts};
use crate::rules::{self, AssetPosition, Margin};
use crate::error::RipcordError;
use crate::state::{Config, Mode, Policy, Protection, RescueKind, RescueParams};

/// Permissionless. Account order is the contract for the rescuer (Agent B).
/// `remaining_accounts` = Phoenix `global_trader_index` accounts, then `active_trader_buffer`
/// accounts (all writable), with the counts in `RescueParams`.
#[derive(Accounts)]
pub struct Rescue<'info> {
    #[account(mut)]
    pub rescuer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    /// Phoenix position authority and CPI signer. Writable: Phoenix marks it writable (D-101).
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
    /// Bounty destination: must belong to the rescuer (I5).
    #[account(mut, token::mint = usdc_mint, token::authority = rescuer)]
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
    // 1. Config not paused, protection active, mode != Paused.
    let config = &ctx.accounts.config;
    let policy = ctx.accounts.protection.policy;
    require!(!config.paused, RipcordError::GuardPaused);
    require!(ctx.accounts.protection.active, RipcordError::ProtectionInactive);
    require!(policy.mode != Mode::Paused, RipcordError::ProtectionInactive);
    // Ladder mode (Plan C) is not needed: S2 is GO (D-102).
    require!(policy.mode == Mode::Auto, RipcordError::UnsupportedKind);
    match params.kind {
        RescueKind::ReduceOnly => require!(params.size_lots > 0, RipcordError::InvalidAmount),
        // A cancel trades nothing: size and price must be unset, not silently ignored (D-111).
        RescueKind::CancelRiskIncreasing => require!(
            params.size_lots == 0 && params.limit_price == 0,
            RipcordError::InvalidAmount
        ),
    }

    // 2. Cooldown (I4, I8).
    let now = Clock::get()?.slot;
    let cooldown = u64::from(policy.cooldown_slots.max(config.min_cooldown_slots));
    if ctx.accounts.protection.rescues > 0 {
        let elapsed = now
            .checked_sub(ctx.accounts.protection.last_rescue_slot)
            .ok_or(RipcordError::MathOverflow)?;
        require!(elapsed >= cooldown, RipcordError::CooldownActive);
    }

    // Phoenix index accounts: gti then atb, both non-empty, all Phoenix-owned.
    let gti_n = usize::from(params.global_trader_index_count);
    let atb_n = usize::from(params.active_trader_buffer_count);
    require!(gti_n > 0 && atb_n > 0, RipcordError::InvalidRemainingAccounts);
    let phoenix_n = gti_n.checked_add(atb_n).ok_or(RipcordError::MathOverflow)?;
    // D-112: with a protocol fee the treasury follows the Phoenix accounts; without one, nothing
    // does. A trailing account keeps the named account order (B's contract) unchanged.
    let fee_bps = config.protocol_fee_bps;
    let treasury_n = usize::from(fee_bps > 0);
    let remaining = ctx.remaining_accounts.len();
    require!(
        !(fee_bps > 0 && remaining == phoenix_n),
        RipcordError::InvalidTreasury
    );
    require!(
        remaining == phoenix_n.checked_add(treasury_n).ok_or(RipcordError::MathOverflow)?,
        RipcordError::InvalidRemainingAccounts
    );
    let (phoenix_accounts, treasury) = ctx.remaining_accounts.split_at(phoenix_n);
    for a in phoenix_accounts.iter() {
        require_keys_eq!(*a.owner, PHOENIX_PROGRAM_ID, RipcordError::InvalidRemainingAccounts);
    }
    let treasury = treasury.first();
    if let Some(t) = treasury {
        check_treasury(t, config)?;
    }
    let (gti, atb) = phoenix_accounts.split_at(gti_n);

    // The market is the orderbook Phoenix will trade on; its symbol must match the request.
    let orderbook = ctx.accounts.orderbook.to_account_info();
    let (asset_id, symbol) = orderbook_asset(&orderbook)?;
    require!(symbol == params.symbol, RipcordError::MarketMismatch);

    let phoenix_program = ctx.accounts.phoenix_program.to_account_info();
    let hawkeye_program = ctx.accounts.hawkeye_program.to_account_info();
    let log_authority = ctx.accounts.phoenix_log_authority.to_account_info();
    let global_config = ctx.accounts.phoenix_global_config.to_account_info();
    let trader = ctx.accounts.trader.to_account_info();
    let perp_asset_map = ctx.accounts.perp_asset_map.to_account_info();
    let spline_collection = ctx.accounts.spline_collection.to_account_info();
    let px = PhoenixAccounts {
        phoenix_program: &phoenix_program,
        hawkeye_program: &hawkeye_program,
        log_authority: &log_authority,
        global_config: &global_config,
        trader: &trader,
        perp_asset_map: &perp_asset_map,
        orderbook: &orderbook,
        spline_collection: &spline_collection,
        global_trader_index: gti,
        active_trader_buffer: atb,
    };
    let reader = HawkeyeReader(&px);

    // 3–4. At risk (I3: no bounty farming on healthy accounts).
    let pre = reader.margin()?;
    require!(rules::at_risk(&pre, policy.trigger_score), RipcordError::NotAtRisk);

    // 5. Validate the action against the live position.
    let pos = reader.asset(asset_id)?;
    require!(pos.base_lots != 0, RipcordError::NotAtRisk);
    let reduce_long = pos.base_lots > 0;
    let protection_info = ctx.accounts.protection.to_account_info();
    let owner = ctx.accounts.protection.owner;
    let trader_key = ctx.accounts.protection.trader;
    let bump = [ctx.accounts.protection.bump];
    let seeds: &[&[u8]] = &[PROTECTION_SEED, owner.as_ref(), trader_key.as_ref(), &bump];

    let (post, reduced_lots, notional_reduced, window_start, window_used) = match params.kind {
        RescueKind::ReduceOnly => {
            reduce_only(&px, &reader, &pre, &pos, reduce_long, &params, &policy, now, &ctx.accounts.protection, &protection_info, seeds, asset_id)?
        }
        RescueKind::CancelRiskIncreasing => {
            // 6. Cancel the trader's resting orders on the position's own side: a bid adds to a
            // long, an ask to a short. Orders on the other side reduce and are left alone.
            px.cancel_side(&protection_info, seeds, reduce_long)?;
            // 7–8. Nothing traded (I1), and the cancel must have released maintenance margin:
            // a no-op cancel would otherwise start the cooldown and block real rescues.
            let post = reader.margin()?;
            let post_pos = reader.asset(asset_id)?;
            require!(post_pos.base_lots == pos.base_lots, RipcordError::NotReduceOnly);
            require!(post.maintenance_margin < pre.maintenance_margin, RipcordError::NothingToCancel);
            require!(
                rules::improved(&pre, &post, 0).ok_or(RipcordError::MathOverflow)?,
                RipcordError::HealthDidNotImprove
            );
            let p = &ctx.accounts.protection;
            (post, 0, 0, p.window_start_slot, p.window_reduced_bps)
        }
    };

    // 9. Bounty (I5): min(base + notional·bps, cap, escrow) → the rescuer's own USDC account.
    let bounty = rules::bounty(
        policy.bounty_base,
        policy.bounty_bps,
        policy.bounty_cap,
        notional_reduced,
        ctx.accounts.escrow.amount,
    );
    // D-112: the protocol fee is a share of the bounty, not an extra charge to the owner.
    let fee = rules::protocol_fee(bounty, fee_bps).ok_or(RipcordError::MathOverflow)?;
    let to_rescuer = bounty.checked_sub(fee).ok_or(RipcordError::MathOverflow)?;
    let escrow_info = ctx.accounts.escrow.to_account_info();
    let pay = |to: AccountInfo<'info>, amount: u64| -> Result<()> {
        if amount == 0 {
            return Ok(());
        }
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                Transfer { from: escrow_info.clone(), to, authority: protection_info.clone() },
                &[seeds],
            ),
            amount,
        )
    };
    pay(ctx.accounts.rescuer_usdc.to_account_info(), to_rescuer)?;
    if fee > 0 {
        let t = treasury.ok_or(RipcordError::InvalidTreasury)?;
        pay(t.clone(), fee)?;
    }

    // 10. Counters + event. A cancel starts the cooldown (I8) but uses no window budget.
    let p = &mut ctx.accounts.protection;
    p.last_rescue_slot = now;
    p.window_start_slot = window_start;
    p.window_reduced_bps = window_used;
    p.rescues = p.rescues.checked_add(1).ok_or(RipcordError::MathOverflow)?;
    p.total_reduced_notional = p
        .total_reduced_notional
        .checked_add(notional_reduced)
        .ok_or(RipcordError::MathOverflow)?;
    p.total_bounty_paid = p
        .total_bounty_paid
        .checked_add(bounty)
        .ok_or(RipcordError::MathOverflow)?;

    emit!(RescueExecuted {
        protection: p.key(),
        trader: trader_key,
        rescuer: ctx.accounts.rescuer.key(),
        kind: params.kind,
        symbol: params.symbol,
        size_lots: reduced_lots,
        pre_score: rules::score(&pre),
        post_score: rules::score(&post),
        pre_tier: pre.risk_tier,
        post_tier: post.risk_tier,
        bounty,
        slot: now,
        protocol_fee: fee,
    });
    Ok(())
}

/// D-112: the treasury is the admin's USDC associated token account, nothing else. Pinning it by
/// derivation keeps the Config layout unchanged and stops a rescuer routing the fee to itself.
fn check_treasury<'a>(treasury: &'a AccountInfo<'a>, config: &Config) -> Result<()> {
    let expected = get_associated_token_address(&config.admin, &config.usdc_mint);
    require_keys_eq!(treasury.key(), expected, RipcordError::InvalidTreasury);
    require!(treasury.is_writable, RipcordError::InvalidTreasury);
    let account = Account::<TokenAccount>::try_from(treasury).map_err(|_| error!(RipcordError::InvalidTreasury))?;
    require_keys_eq!(account.mint, config.usdc_mint, RipcordError::InvalidTreasury);
    require_keys_eq!(account.owner, config.admin, RipcordError::InvalidTreasury);
    Ok(())
}

/// `ReduceOnly` steps 5–8. Returns (post margin, lots reduced, notional reduced, new window).
#[allow(clippy::too_many_arguments)]
fn reduce_only<'info>(
    px: &PhoenixAccounts<'_, 'info>,
    reader: &HawkeyeReader<'_, '_, 'info>,
    pre: &Margin,
    pos: &AssetPosition,
    reduce_long: bool,
    params: &RescueParams,
    policy: &Policy,
    now: u64,
    protection: &Protection,
    protection_info: &AccountInfo<'info>,
    seeds: &[&[u8]],
    asset_id: u32,
) -> Result<(Margin, u64, u64, u64, u16)> {
    let abs_before = pos.base_lots.unsigned_abs();
    require!(
        params.size_lots <= rules::max_step_lots(abs_before, policy.max_step_bps),
        RipcordError::StepTooLarge
    );
    let step = rules::step_bps(params.size_lots, abs_before).ok_or(RipcordError::MathOverflow)?;
    let (window_start, window_used) = rules::apply_window(
        now,
        protection.window_start_slot,
        protection.window_reduced_bps,
        step,
        policy.max_total_bps,
        WINDOW_SLOTS,
    )
    .ok_or(RipcordError::WindowCapExceeded)?;
    require!(
        rules::limit_within_band(reduce_long, params.limit_price, pos.mark_price_ticks, policy.max_slippage_bps),
        RipcordError::SlippageTooHigh
    );

    // 6. Reduce-only market order, side opposite the position (I1), signed by the Protection PDA.
    px.place_reduce_only(protection_info, seeds, !reduce_long, params.size_lots, params.limit_price)?;

    // 7–8. Re-read; the position must have shrunk without flipping (I1), health must improve.
    let post = reader.margin()?;
    let post_pos = reader.asset(asset_id)?;
    let abs_after = post_pos.base_lots.unsigned_abs();
    require!(
        abs_after < abs_before && (post_pos.base_lots == 0 || (post_pos.base_lots > 0) == reduce_long),
        RipcordError::NotReduceOnly
    );
    require!(
        rules::improved(pre, &post, policy.min_improvement).ok_or(RipcordError::MathOverflow)?,
        RipcordError::HealthDidNotImprove
    );
    let reduced_lots = abs_before - abs_after;
    // Quote lots are USDC atoms (D-106).
    let notional_reduced = pos
        .position_value_quote_lots
        .unsigned_abs()
        .saturating_sub(post_pos.position_value_quote_lots.unsigned_abs());
    Ok((post, reduced_lots, notional_reduced, window_start, window_used))
}
