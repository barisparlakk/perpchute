//! Health reading and the Phoenix order CPI (SPEC §5.3 steps 3, 6, 7; D-102, D-106).
//!
//! Instruction bytes come from phoenix-rise-ix's own builders (rise-public 84e95e5), not from a
//! hand-written encoding: `create_hawkeye_view_margin[_for_asset]_ix` and
//! `create_place_market_order_delegated_ix`, `create_cancel_up_to_ix`. Only the account/key types are converted.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};
use anchor_lang::solana_program::program::{get_return_data, invoke, invoke_signed};
use phoenix_rise_ix::cancel_orders::{create_cancel_up_to_ix, CancelUpToParams};
use phoenix_rise_ix::hawkeye::{
    create_hawkeye_view_margin_for_asset_ix, create_hawkeye_view_margin_ix, decode_hawkeye_return,
    HawkeyeTraderViewAccounts, ViewAssetReturn, ViewMarginReturn,
};
use phoenix_rise_ix::market_order::{
    create_place_market_order_delegated_ix, MarketOrderDelegatedParams, MarketOrderParams,
};
use phoenix_rise_ix::types::{OrderFlags, SelfTradeBehavior, Side};

use crate::constants::{HAWKEYE_PROGRAM_ID, PHOENIX_PROGRAM_ID};
use crate::error::RipcordError;
use crate::rules::{AssetPosition, Margin};

/// Swappable health source (SPEC §5.4 Plan A/B/C). Plan A = [`HawkeyeReader`].
pub trait HealthReader {
    fn margin(&self) -> Result<Margin>;
    fn asset(&self, asset_id: u32) -> Result<AssetPosition>;
}

// phoenix-rise-ix names its own `solana_pubkey::Pubkey` (not re-exported); convert through bytes
// without naming it, so a 3.x/4.x version split cannot break the build.
fn to_px<T: From<[u8; 32]>>(k: &Pubkey) -> T {
    T::from(k.to_bytes())
}

fn from_px<T: AsRef<[u8]>>(k: &T) -> Pubkey {
    let mut b = [0u8; 32];
    b.copy_from_slice(k.as_ref());
    Pubkey::new_from_array(b)
}

fn to_ix(ix: phoenix_rise_ix::types::Instruction) -> Instruction {
    Instruction {
        program_id: from_px(&ix.program_id),
        accounts: ix
            .accounts
            .iter()
            .map(|m| AccountMeta {
                pubkey: from_px(&m.pubkey),
                is_signer: m.is_signer,
                is_writable: m.is_writable,
            })
            .collect(),
        data: ix.data,
    }
}

/// The Phoenix accounts every view and the order share.
pub struct PhoenixAccounts<'a, 'info> {
    pub phoenix_program: &'a AccountInfo<'info>,
    pub hawkeye_program: &'a AccountInfo<'info>,
    pub log_authority: &'a AccountInfo<'info>,
    pub global_config: &'a AccountInfo<'info>,
    pub trader: &'a AccountInfo<'info>,
    pub perp_asset_map: &'a AccountInfo<'info>,
    pub orderbook: &'a AccountInfo<'info>,
    pub spline_collection: &'a AccountInfo<'info>,
    pub global_trader_index: &'a [AccountInfo<'info>],
    pub active_trader_buffer: &'a [AccountInfo<'info>],
}

impl<'a, 'info> PhoenixAccounts<'a, 'info> {
    fn keys<T: From<[u8; 32]>>(list: &[AccountInfo<'info>]) -> Vec<T> {
        list.iter().map(|a| to_px(a.key)).collect()
    }

    fn view_accounts(&self) -> HawkeyeTraderViewAccounts {
        HawkeyeTraderViewAccounts {
            phoenix_program_id: to_px(self.phoenix_program.key),
            global_config: to_px(self.global_config.key),
            global_trader_index: Self::keys(self.global_trader_index),
            active_trader_buffer: Self::keys(self.active_trader_buffer),
            perp_asset_map: to_px(self.perp_asset_map.key),
            trader: to_px(self.trader.key),
        }
    }

    fn infos(&self, extra: &[&AccountInfo<'info>]) -> Vec<AccountInfo<'info>> {
        let mut v = vec![
            self.phoenix_program.clone(),
            self.hawkeye_program.clone(),
            self.log_authority.clone(),
            self.global_config.clone(),
            self.trader.clone(),
            self.perp_asset_map.clone(),
            self.orderbook.clone(),
            self.spline_collection.clone(),
        ];
        v.extend(self.global_trader_index.iter().cloned());
        v.extend(self.active_trader_buffer.iter().cloned());
        v.extend(extra.iter().map(|a| (*a).clone()));
        v
    }

    fn view(&self, ix: phoenix_rise_ix::types::Instruction) -> Result<Vec<u8>> {
        let ix = to_ix(ix);
        require_keys_eq!(ix.program_id, HAWKEYE_PROGRAM_ID, RipcordError::InvalidHealthData);
        invoke(&ix, &self.infos(&[]))?;
        let (program, data) = get_return_data().ok_or(RipcordError::InvalidHealthData)?;
        require_keys_eq!(program, HAWKEYE_PROGRAM_ID, RipcordError::InvalidHealthData);
        Ok(data)
    }

    /// Step 6: `PlaceMarketOrderDelegated`, IOC, always `ReduceOnly` (I1), worst price =
    /// `limit_price`, signed by the Protection PDA as primary position authority (D-101, D-104).
    pub fn place_reduce_only(
        &self,
        protection: &AccountInfo<'info>,
        signer_seeds: &[&[u8]],
        side_is_bid: bool,
        size_lots: u64,
        limit_price: u64,
    ) -> Result<()> {
        let order = MarketOrderParams::builder()
            .trader(to_px(protection.key))
            .trader_account(to_px(self.trader.key))
            .perp_asset_map(to_px(self.perp_asset_map.key))
            .orderbook(to_px(self.orderbook.key))
            .spline_collection(to_px(self.spline_collection.key))
            .global_trader_index(Self::keys(self.global_trader_index))
            .active_trader_buffer(Self::keys(self.active_trader_buffer))
            .side(if side_is_bid { Side::Bid } else { Side::Ask })
            .price_in_ticks(limit_price)
            .num_base_lots(size_lots)
            .self_trade_behavior(SelfTradeBehavior::CancelProvide)
            .client_order_id(0x5249_5043) // "RIPC"
            .order_flags(OrderFlags::ReduceOnly)
            .build()
            .map_err(|_| error!(RipcordError::InvalidRemainingAccounts))?;
        let params = MarketOrderDelegatedParams::builder()
            .market_order(order)
            .trader_wallet(to_px(protection.key))
            .permission_account(to_px(protection.key))
            .build()
            .map_err(|_| error!(RipcordError::InvalidRemainingAccounts))?;
        let ix = to_ix(
            create_place_market_order_delegated_ix(params)
                .map_err(|_| error!(RipcordError::InvalidRemainingAccounts))?,
        );
        require_keys_eq!(ix.program_id, PHOENIX_PROGRAM_ID, RipcordError::InvalidRemainingAccounts);
        invoke_signed(&ix, &self.infos(&[protection]), &[signer_seeds])?;
        Ok(())
    }

    /// `CancelRiskIncreasing` (D-111): Phoenix `CancelUpTo { side, None, None }` cancels every
    /// resting order of this trader on one side of this market. It is signed by the Protection
    /// PDA as the plain `trader` signer: Phoenix accepts a position authority there and has no
    /// delegated cancel variant (D-111 spike). It places nothing and moves no funds.
    pub fn cancel_side(
        &self,
        protection: &AccountInfo<'info>,
        signer_seeds: &[&[u8]],
        side_is_bid: bool,
    ) -> Result<()> {
        let params = CancelUpToParams::builder()
            .trader(to_px(protection.key))
            .trader_account(to_px(self.trader.key))
            .perp_asset_map(to_px(self.perp_asset_map.key))
            .orderbook(to_px(self.orderbook.key))
            .spline_collection(to_px(self.spline_collection.key))
            .global_trader_index(Self::keys(self.global_trader_index))
            .active_trader_buffer(Self::keys(self.active_trader_buffer))
            .side(if side_is_bid { Side::Bid } else { Side::Ask })
            .build()
            .map_err(|_| error!(RipcordError::InvalidRemainingAccounts))?;
        let ix = to_ix(
            create_cancel_up_to_ix(params).map_err(|_| error!(RipcordError::InvalidRemainingAccounts))?,
        );
        require_keys_eq!(ix.program_id, PHOENIX_PROGRAM_ID, RipcordError::InvalidRemainingAccounts);
        invoke_signed(&ix, &self.infos(&[protection]), &[signer_seeds])?;
        Ok(())
    }
}

/// Plan A: Hawkeye CPI + return data (D-102), ~10k CU per view.
pub struct HawkeyeReader<'r, 'a, 'info>(pub &'r PhoenixAccounts<'a, 'info>);

impl HealthReader for HawkeyeReader<'_, '_, '_> {
    fn margin(&self) -> Result<Margin> {
        let data = self.0.view(create_hawkeye_view_margin_ix(self.0.view_accounts()))?;
        let m: ViewMarginReturn = decode_hawkeye_return(&data, "view_margin")
            .map_err(|_| error!(RipcordError::InvalidHealthData))?;
        Ok(Margin {
            maintenance_margin: m.maintenance_margin_quote_lots,
            effective_collateral: m.effective_collateral_quote_lots,
            risk_tier: m.risk_tier,
        })
    }

    fn asset(&self, asset_id: u32) -> Result<AssetPosition> {
        let data = self
            .0
            .view(create_hawkeye_view_margin_for_asset_ix(self.0.view_accounts(), asset_id))?;
        let a: ViewAssetReturn = decode_hawkeye_return(&data, "view_margin_for_asset")
            .map_err(|_| error!(RipcordError::InvalidHealthData))?;
        require!(a.asset_id == asset_id, RipcordError::InvalidHealthData);
        Ok(AssetPosition {
            base_lots: a.base_lots,
            mark_price_ticks: a.mark_price_ticks,
            position_value_quote_lots: a.position_value_quote_lots,
        })
    }
}

/// Phoenix `OrderbookHeader` (phoenix-rise-accounts orderbook/header.rs, repr(C)):
/// discriminant u64 @0, market_status u8 @8, base_lots_decimals i8 @9, pad[6] @10,
/// sequence_number: `SequenceNumber { sequence_number: u64, last_update_slot: u64 }` @16
/// (16 bytes, const-asserted in accounts/src/common.rs), asset_id u32 @32, pad[4] @36,
/// asset_symbol [u8;16] @40, tick_size @56. Verified on the fork SOL orderbook (D-107).
pub const ORDERBOOK_ASSET_ID_OFFSET: usize = 32;
pub const ORDERBOOK_SYMBOL_OFFSET: usize = 40;

/// The market the order will trade on, read from the Phoenix-owned orderbook account.
pub fn orderbook_asset(orderbook: &AccountInfo) -> Result<(u32, [u8; 16])> {
    require_keys_eq!(*orderbook.owner, PHOENIX_PROGRAM_ID, RipcordError::MarketMismatch);
    let data = orderbook.try_borrow_data()?;
    parse_orderbook_header(&data)
}

/// Pure header parse (unit-tested against the real mainnet SOL orderbook header bytes).
pub fn parse_orderbook_header(data: &[u8]) -> Result<(u32, [u8; 16])> {
    require!(
        data.len() >= ORDERBOOK_SYMBOL_OFFSET + 16,
        RipcordError::MarketMismatch
    );
    let disc = phoenix_orderbook_discriminant();
    require!(data[..8] == disc, RipcordError::MarketMismatch);
    let mut id = [0u8; 4];
    id.copy_from_slice(&data[ORDERBOOK_ASSET_ID_OFFSET..ORDERBOOK_ASSET_ID_OFFSET + 4]);
    let mut sym = [0u8; 16];
    sym.copy_from_slice(&data[ORDERBOOK_SYMBOL_OFFSET..ORDERBOOK_SYMBOL_OFFSET + 16]);
    Ok((u32::from_le_bytes(id), sym))
}

/// `sha2_const(b"account:orderbook")`, as phoenix-rise-accounts discriminants.rs derives it.
pub fn phoenix_orderbook_discriminant() -> [u8; 8] {
    phoenix_rise_ix::sha2_const(b"account:orderbook").to_le_bytes()
}
