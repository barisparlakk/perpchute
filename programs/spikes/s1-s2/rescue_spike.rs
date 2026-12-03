//! Spike S1 + S2 (throwaway). Dropped into Phoenix's `rise-public/programs/example-program`
//! by `run.sh`; not part of the Guard.
//!
//! S1: a PDA of *our* program is the trader's Phoenix position authority and places a
//!     reduce-only market order via `PlaceMarketOrderDelegated` + `invoke_signed`.
//! S2: health is read on-chain by CPI into Hawkeye `view_margin` (return data), before and
//!     after the order, and the instruction fails unless the score improved.
use borsh::{BorshDeserialize, BorshSerialize};
use phoenix_rise::ix;
use phoenix_rise::ix::types::{OrderFlags, SelfTradeBehavior, Side};
use pinocchio::account_info::AccountInfo;
use pinocchio::instruction::Signer;
use pinocchio::program_error::ProgramError;
use pinocchio::pubkey::find_program_address;
use pinocchio::{ProgramResult, msg, seeds};

use crate::common::dynamic_tail;
use crate::cpi::{MAX_CPI_ACCOUNTS, check_program_id};

pub const GUARD_SEED: &[u8] = b"ripcord_guard";

#[derive(Debug, Clone, BorshDeserialize, BorshSerialize)]
pub struct RescueSpikeParams {
    pub side: Side,
    pub num_base_lots: u64,
    pub num_quote_lots: Option<u64>,
    pub global_trader_index_count: u8,
    pub active_trader_buffer_count: u8,
}

struct Health {
    score: u64,
    tier: u8,
    mm: u64,
    eff: i64,
}

pub(crate) fn process(accounts: &[AccountInfo], params: &RescueSpikeParams) -> ProgramResult {
    const FIXED: usize = 9;
    let (global_trader_index, active_trader_buffer) = dynamic_tail(
        accounts,
        FIXED,
        params.global_trader_index_count as usize,
        params.active_trader_buffer_count as usize,
    )?;
    let phoenix_program = &accounts[0];
    let hawkeye_program = &accounts[1];
    let log_authority = &accounts[2];
    let global_config = &accounts[3];
    let guard = &accounts[4];
    let trader_account = &accounts[5];
    let perp_asset_map = &accounts[6];
    let orderbook = &accounts[7];
    let spline_collection = &accounts[8];

    check_program_id(phoenix_program, &ix::PHOENIX_PROGRAM_ID, "Phoenix")?;
    check_program_id(hawkeye_program, &ix::HAWKEYE_PROGRAM_ID, "Hawkeye")?;
    let (expected_guard, bump) =
        find_program_address(&[GUARD_SEED, trader_account.key()], &crate::ID);
    if &expected_guard != guard.key() {
        msg!("rescue-spike: guard is not the PDA for this trader");
        return Err(ProgramError::InvalidSeeds);
    }

    let read_health = |label: &str| -> Result<Health, ProgramError> {
        let view = ix::cpi::hawkeye::ViewMargin {
            hawkeye_program,
            phoenix_program,
            global_config,
            global_trader_index,
            active_trader_buffer,
            perp_asset_map,
            trader: trader_account,
        };
        let mut scratch = ix::cpi::CpiScratch::<
            { MAX_CPI_ACCOUNTS },
            { ix::cpi::hawkeye::ViewMargin::DATA_LEN },
        >::new(hawkeye_program);
        let m = view.invoke_and_decode(&mut scratch)?;
        // score = maintenance_margin / effective_collateral * 1000 (SPEC §4); collateral <= 0 => max.
        let score = if m.effective_collateral_quote_lots <= 0 {
            u64::MAX
        } else {
            let s = (m.maintenance_margin_quote_lots as u128)
                .checked_mul(1000)
                .ok_or(ProgramError::ArithmeticOverflow)?
                / (m.effective_collateral_quote_lots as u128);
            u64::try_from(s).unwrap_or(u64::MAX)
        };
        msg!(&format!(
            "rescue-spike: {label} score={} tier={} state={} liquidatable={} mm={} eff_collateral={} positions={}",
            score,
            m.risk_tier,
            m.risk_state,
            m.is_liquidatable,
            m.maintenance_margin_quote_lots,
            m.effective_collateral_quote_lots,
            m.position_count
        ));
        Ok(Health {
            score,
            tier: m.risk_tier,
            mm: m.maintenance_margin_quote_lots,
            eff: m.effective_collateral_quote_lots,
        })
    };

    let pre = read_health("pre")?;

    let order = ix::cpi::phoenix::PlaceMarketOrderDelegated {
        phoenix_program,
        log_authority,
        global_config,
        // Signing as the primary position authority: permission_account = the same key
        // (phoenix-rise ix/src/market_order.rs `MarketOrderDelegatedParamsBuilder`).
        trader_wallet: guard,
        permission_account: guard,
        trader_account,
        perp_asset_map,
        global_trader_index,
        active_trader_buffer,
        orderbook,
        spline_collection,
    };
    let mut scratch = ix::cpi::CpiScratch::<
        { MAX_CPI_ACCOUNTS },
        { ix::cpi::phoenix::PlaceMarketOrderDelegated::MAX_DATA_LEN },
    >::new(phoenix_program);
    let bump_bytes = [bump];
    let signer_seeds = seeds!(GUARD_SEED, trader_account.key(), &bump_bytes);
    msg!("rescue-spike: CPI PlaceMarketOrderDelegated (ReduceOnly) signed by guard PDA");
    order.invoke_signed(
        ix::cpi::phoenix::PlaceMarketOrderDelegatedArgs {
            side: params.side,
            price_in_ticks: None,
            num_base_lots: params.num_base_lots,
            num_quote_lots: params.num_quote_lots,
            min_base_lots_to_fill: 0,
            min_quote_lots_to_fill: 0,
            self_trade_behavior: SelfTradeBehavior::CancelProvide,
            match_limit: None,
            client_order_id: 0x5249_5043, // "RIPC"
            last_valid_slot: None,
            order_flags: OrderFlags::ReduceOnly, // always: the guard can never add exposure
            cancel_existing: false,
        },
        &[Signer::from(&signer_seeds)],
        &mut scratch,
    )?;

    let post = read_health("post")?;
    // Exact ratio comparison (post.mm/post.eff < pre.mm/pre.eff) by cross-multiplication; the x1000
    // integer score is too coarse for well-collateralised accounts.
    let improved = if post.eff <= 0 {
        false
    } else if pre.eff <= 0 {
        true
    } else {
        (post.mm as u128).checked_mul(pre.eff as u128).ok_or(ProgramError::ArithmeticOverflow)?
            < (pre.mm as u128).checked_mul(post.eff as u128).ok_or(ProgramError::ArithmeticOverflow)?
    };
    if !improved {
        msg!("rescue-spike: health did not improve");
        return Err(ProgramError::Custom(0x5201));
    }
    msg!(&format!(
        "rescue-spike: OK pre_score={} post_score={} pre_tier={} post_tier={}",
        pre.score, post.score, pre.tier, post.tier
    ));
    Ok(())
}
