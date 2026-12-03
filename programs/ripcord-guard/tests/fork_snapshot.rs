//! The full `rescue` path on LiteSVM with the real Phoenix and Hawkeye binaries and real account
//! state, copied read-only from the local fork by `scripts/snapshot_fork.py` into
//! `tests/fixtures/fork/` (gitignored: ~8 MB of third-party binaries and mainnet account data).
//! Without a snapshot these tests print a skip line and pass.
//!
//! Covers I7 (slippage band against Hawkeye's live mark) and, when the snapshot's position can
//! be reduced, a landed rescue with its I1/I5 post-conditions and the same-slot duplicate (I8).

mod common;

use std::collections::HashMap;
use std::path::PathBuf;

use common::*;
use litesvm::LiteSVM;
use phoenix_rise_ix::hawkeye::{
    create_hawkeye_view_margin_for_asset_ix, create_hawkeye_view_margin_ix, decode_hawkeye_return,
    HawkeyeTraderViewAccounts, ViewAssetReturn, ViewMarginReturn,
};
use solana_account::Account;
use solana_instruction::{AccountMeta, Instruction};
use solana_keypair::Keypair;
use solana_pubkey::Pubkey;
use solana_signer::Signer;
use solana_transaction::Transaction;

const COMPUTE_BUDGET: Pubkey = Pubkey::from_str_const("ComputeBudget111111111111111111111111111111");
const CLOCK: &str = "SysvarC1ock11111111111111111111111111111111";
const LAST_RESTART: &str = "SysvarLastRestartS1ot1111111111111111111111";

fn dir() -> PathBuf {
    crate_dir().join("tests/fixtures/fork")
}

fn b64(s: &str) -> Vec<u8> {
    let val = |c: u8| -> u32 {
        match c {
            b'A'..=b'Z' => (c - b'A') as u32,
            b'a'..=b'z' => (c - b'a' + 26) as u32,
            b'0'..=b'9' => (c - b'0' + 52) as u32,
            b'+' => 62,
            b'/' => 63,
            _ => panic!("base64 {c}"),
        }
    };
    let bytes: Vec<u8> = s.bytes().filter(|&c| c != b'=').collect();
    let mut out = Vec::with_capacity(bytes.len() * 3 / 4);
    for chunk in bytes.chunks(4) {
        let mut n = 0u32;
        for (i, &c) in chunk.iter().enumerate() {
            n |= val(c) << (18 - 6 * i);
        }
        let k = chunk.len() - 1;
        out.extend_from_slice(&n.to_be_bytes()[1..1 + k]);
    }
    out
}

fn px<T: From<[u8; 32]>>(k: &Pubkey) -> T {
    T::from(k.to_bytes())
}
fn from_px<T: AsRef<[u8]>>(k: &T) -> Pubkey {
    Pubkey::try_from(k.as_ref()).expect("32 bytes")
}

struct Fork {
    env: Env,
    roles: HashMap<String, Pubkey>,
    market: PhoenixMarket,
    rescuer: Keypair,
    rescuer_usdc: Pubkey,
    slot: u64,
    /// Logs of the last transaction `send` landed.
    logs: Vec<String>,
}

struct View {
    mm: u64,
    eff: i64,
    tier: u8,
    base_lots: i64,
    mark: u64,
    value: i64,
}

impl Fork {
    fn load() -> Option<Self> {
        let manifest = dir().join("manifest.json");
        let Ok(raw) = std::fs::read_to_string(&manifest) else {
            eprintln!("SKIP: no fork snapshot at {} (run scripts/snapshot_fork.py)", manifest.display());
            return None;
        };
        let m: serde_json::Value = serde_json::from_str(&raw).expect("manifest");
        let mut svm = LiteSVM::new();
        svm.add_program_from_file(PROGRAM_ID, crate_dir().join("../target/deploy/ripcord_guard.so")).expect("guard");
        svm.add_program_from_file(PHOENIX_PROGRAM_ID, dir().join("phoenix.so")).expect("phoenix");
        svm.add_program_from_file(HAWKEYE_PROGRAM_ID, dir().join("hawkeye.so")).expect("hawkeye");
        let mut roles = HashMap::new();
        for a in m["accounts"].as_array().expect("accounts") {
            let key: Pubkey = a["pubkey"].as_str().unwrap().parse().unwrap();
            let data = b64(a["data"].as_str().unwrap());
            let role = a["role"].as_str().unwrap().to_string();
            if a["pubkey"] == CLOCK {
                let f = |i: usize| u64::from_le_bytes(data[i * 8..i * 8 + 8].try_into().unwrap());
                svm.set_sysvar(&solana_clock::Clock {
                    slot: f(0),
                    epoch_start_timestamp: f(1) as i64,
                    epoch: f(2),
                    leader_schedule_epoch: f(3),
                    unix_timestamp: f(4) as i64,
                });
            } else if a["pubkey"] == LAST_RESTART {
                // Phoenix is "active" only while this matches GlobalConfiguration's
                // acknowledged_restart_slot; LiteSVM's default (0) reads as maintenance.
                svm.set_sysvar(&solana_last_restart_slot::LastRestartSlot {
                    last_restart_slot: u64::from_le_bytes(data[..8].try_into().unwrap()),
                });
            } else {
                svm.set_account(
                    key,
                    Account {
                        lamports: a["lamports"].as_u64().unwrap(),
                        data,
                        owner: a["owner"].as_str().unwrap().parse().unwrap(),
                        executable: false,
                        rent_epoch: 0,
                    },
                )
                .expect("account");
            }
            roles.insert(role, key);
        }
        let market = PhoenixMarket {
            perp_asset_map: roles["perp_asset_map"],
            orderbook: roles["orderbook"],
            spline_collection: roles["spline_collection"],
            global_trader_index: vec![roles["global_trader_index[0]"]],
            active_trader_buffer: vec![roles["active_trader_buffer[0]"]],
        };
        let mut env = Env::from_svm(svm);
        let rescuer = Keypair::new();
        env.svm.airdrop(&rescuer.pubkey(), 1_000_000_000).expect("airdrop");
        let rescuer_usdc = ata(&rescuer.pubkey(), &USDC_MINT);
        env.set_token_account(rescuer_usdc, &rescuer.pubkey(), 0);
        let slot = m["slot"].as_u64().unwrap();
        Some(Self { env, roles, market, rescuer, rescuer_usdc, slot, logs: vec![] })
    }

    fn protection(&self) -> Pubkey {
        self.roles["protection"]
    }

    fn trader(&self) -> Pubkey {
        self.roles["trader"]
    }

    fn view_accounts(&self) -> HawkeyeTraderViewAccounts {
        HawkeyeTraderViewAccounts {
            phoenix_program_id: px(&PHOENIX_PROGRAM_ID),
            global_config: px(&PHOENIX_GLOBAL_CONFIG),
            global_trader_index: self.market.global_trader_index.iter().map(px).collect(),
            active_trader_buffer: self.market.active_trader_buffer.iter().map(px).collect(),
            perp_asset_map: px(&self.market.perp_asset_map),
            trader: px(&self.trader()),
        }
    }

    fn simulate(&mut self, ix: phoenix_rise_ix::types::Instruction) -> Vec<u8> {
        let ix = Instruction {
            program_id: from_px(&ix.program_id),
            accounts: ix
                .accounts
                .iter()
                .map(|a| AccountMeta { pubkey: from_px(&a.pubkey), is_signer: a.is_signer, is_writable: a.is_writable })
                .collect(),
            data: ix.data,
        };
        self.env.svm.expire_blockhash();
        let payer = self.rescuer.insecure_clone();
        let tx = Transaction::new_signed_with_payer(&[ix], Some(&payer.pubkey()), &[&payer], self.env.svm.latest_blockhash());
        let r = self.env.svm.simulate_transaction(tx).unwrap_or_else(|e| panic!("view: {:?} {:?}", e.err, e.meta.logs));
        r.meta.return_data.data
    }

    /// Hawkeye's view of the snapshot trader, as the Guard reads it.
    fn view(&mut self, asset_id: u32) -> View {
        let m: ViewMarginReturn =
            decode_hawkeye_return(&self.simulate(create_hawkeye_view_margin_ix(self.view_accounts())), "view_margin").expect("margin");
        let a: ViewAssetReturn = decode_hawkeye_return(
            &self.simulate(create_hawkeye_view_margin_for_asset_ix(self.view_accounts(), asset_id)),
            "view_margin_for_asset",
        )
        .expect("asset");
        View {
            mm: m.maintenance_margin_quote_lots,
            eff: m.effective_collateral_quote_lots,
            tier: m.risk_tier,
            base_lots: a.base_lots,
            mark: a.mark_price_ticks,
            value: a.position_value_quote_lots,
        }
    }

    /// Sends rescue instructions in one transaction with a 1.4M CU limit. Returns CU used.
    fn send(&mut self, ixs: Vec<Instruction>) -> Result<u64, String> {
        let mut all = vec![Instruction {
            program_id: COMPUTE_BUDGET,
            accounts: vec![],
            data: [vec![2u8], 1_400_000u32.to_le_bytes().to_vec()].concat(),
        }];
        all.extend(ixs);
        self.env.svm.expire_blockhash();
        let payer = self.rescuer.insecure_clone();
        let tx = Transaction::new_signed_with_payer(&all, Some(&payer.pubkey()), &[&payer], self.env.svm.latest_blockhash());
        let m = self.env.svm.send_transaction(tx).map_err(|f| format!("{:?} | logs: {:?}", f.err, f.meta.logs))?;
        self.logs = m.logs;
        Ok(m.compute_units_consumed)
    }

    /// (bounty, protocol_fee) from the `RescueExecuted` event of the last landed transaction.
    fn rescue_event(&self) -> (u64, u64) {
        let disc = self.env.idl.disc("RescueExecuted");
        let ev = self
            .logs
            .iter()
            .filter_map(|l| l.strip_prefix("Program data: "))
            .map(b64)
            .find(|d| d[..8] == disc)
            .expect("RescueExecuted in logs");
        // disc 8, three keys 96, kind 1, symbol 16, size 8, scores 8, tiers 2 → bounty , slot, fee.
        let rd = |o: usize| u64::from_le_bytes(ev[o..o + 8].try_into().unwrap());
        assert_eq!(ev.len(), 163, "RescueExecuted ends with protocol_fee");
        (rd(139), rd(155))
    }

    fn rescue_ix(&self, size_lots: u64, limit_price: u64) -> Instruction {
        let a = RescueArgs { kind: 1, symbol: symbol("SOL"), size_lots, limit_price, gti: 1, atb: 1 };
        self.env.rescue_ix(&self.rescuer.pubkey(), &self.rescuer_usdc, &self.protection(), &self.trader(), &self.market, &a)
    }

    /// Writes a u16 policy field at `off` within the policy (1 trigger_score, 5 min_improvement).
    fn set_policy_u16(&mut self, off: usize, v: u16) {
        let p = self.protection();
        let mut a = self.env.svm.get_account(&p).unwrap();
        let o = 8 + 32 + 32 + 2 + off;
        a.data[o..o + 2].copy_from_slice(&v.to_le_bytes());
        self.env.svm.set_account(p, a).unwrap();
    }
}

fn score(v: &View) -> u64 {
    if v.eff <= 0 { u64::MAX } else { (v.mm as u128 * 1000 / v.eff as u128) as u64 }
}

/// The band edge the Guard accepts, and the first price past it.
fn band(reduce_long: bool, mark: u64, bps: u64) -> (u64, u64) {
    let d = 10_000u128;
    if reduce_long {
        let edge = (mark as u128 * (d - bps as u128)).div_ceil(d) as u64;
        (edge, edge - 1)
    } else {
        let edge = (mark as u128 * (d + bps as u128) / d) as u64;
        (edge, edge + 1)
    }
}

/// Puts the snapshot Protection in a rescuable state: fresh window, no cooldown, and a trigger
/// at or below the account's live score (the fork account may have been rescued back to health).
fn arm(f: &mut Fork) -> (View, u16, u16, u16) {
    let p = f.env.protection(&f.protection()).expect("protection");
    let pol = &p.policy_bytes;
    let rd16 = |o: usize| u16::from_le_bytes([pol[o], pol[o + 1]]);
    let (trigger, max_step, slippage) = (rd16(1), rd16(7), rd16(15));
    let v = f.view(0);
    let s = score(&v);
    println!(
        "snapshot slot {}: mm {} eff {} score {} tier {} SOL {} lots mark {} value {} | policy trigger {} step {} slippage {}",
        f.slot, v.mm, v.eff, s, v.tier, v.base_lots, v.mark, v.value, trigger, max_step, slippage
    );
    let protection = f.protection();
    f.env.set_rescue_state(&protection, 0, 0, 0, 0);
    if s < u64::from(trigger) {
        // A healthy snapshot account: make it count as at risk and accept any strict
        // improvement, so the rest of the path (order, post-checks, bounty) runs for real.
        let t = (s.max(1)).min(u64::from(u16::MAX)) as u16;
        println!("account below trigger: trigger {trigger} → {t}, min_improvement → 0 for the test");
        f.set_policy_u16(1, t);
        f.set_policy_u16(5, 0);
    }
    (v, trigger, max_step, slippage)
}

#[test]
fn i7_slippage_band_against_live_mark() {
    let Some(mut f) = Fork::load() else { return };
    let (v, _, max_step, slippage) = arm(&mut f);
    assert!(v.base_lots != 0, "the snapshot trader must hold a SOL position");
    let reduce_long = v.base_lots > 0;
    let size = (v.base_lots.unsigned_abs() as u128 * max_step as u128 / 10_000) as u64;
    assert!(size > 0);
    let (_, outside) = band(reduce_long, v.mark, slippage as u64);
    let code = f.env.idl.err("SlippageTooHigh");
    assert_custom(f.send(vec![f.rescue_ix(size, outside)]).map(|_| ()), code);
    // Far outside, too (a rescuer trying to dump at any price).
    let absurd = if reduce_long { 1 } else { v.mark * 100 };
    assert_custom(f.send(vec![f.rescue_ix(size, absurd)]).map(|_| ()), code);
    // State untouched.
    let p = f.env.protection(&f.protection()).unwrap();
    assert_eq!((p.rescues, p.last_rescue_slot), (0, 0));
}

#[test]
fn i1_landed_rescue_reduces_only_pays_bounty_and_blocks_duplicate() {
    let Some(mut f) = Fork::load() else { return };
    let (v, _, max_step, slippage) = arm(&mut f);
    let reduce_long = v.base_lots > 0;
    let abs = v.base_lots.unsigned_abs();
    let size = (abs as u128 * max_step as u128 / 10_000) as u64;
    let (edge, _) = band(reduce_long, v.mark, slippage as u64);
    let escrow = ata(&f.protection(), &USDC_MINT);
    let escrow_before = token_amount(&f.env.svm, &escrow).unwrap();

    let res = f.send(vec![f.rescue_ix(size, edge)]);
    let cu = match res {
        Ok(cu) => cu,
        Err(e) => panic!("rescue at the band edge (size {size}, limit {edge}, mark {}) failed: {e}", v.mark),
    };
    let after = f.view(0);
    let p = f.env.protection(&f.protection()).unwrap();
    let paid = token_amount(&f.env.svm, &f.rescuer_usdc).unwrap();
    println!(
        "landed: {cu} CU | SOL {} → {} lots | score {} → {} | bounty {paid} | escrow {escrow_before} → {}",
        v.base_lots,
        after.base_lots,
        score(&v),
        score(&after),
        token_amount(&f.env.svm, &escrow).unwrap()
    );
    // I1: smaller, same side, no more than the step.
    assert!(after.base_lots.unsigned_abs() < abs && (after.base_lots == 0 || (after.base_lots > 0) == reduce_long));
    assert!(abs - after.base_lots.unsigned_abs() <= size);
    // I5: the bounty left the escrow for the rescuer only, within the cap.
    assert_eq!(escrow_before - token_amount(&f.env.svm, &escrow).unwrap(), paid);
    assert_eq!(p.total_bounty_paid, paid);
    assert_eq!(p.rescues, 1);
    // I8: the same rescue again in the same slot is refused.
    let again = f.send(vec![f.rescue_ix(1, edge)]).map(|_| ());
    assert_custom(again, f.env.idl.err("CooldownActive"));
}

#[test]
fn i8_two_rescues_in_one_transaction() {
    let Some(mut f) = Fork::load() else { return };
    let (v, _, max_step, slippage) = arm(&mut f);
    let reduce_long = v.base_lots > 0;
    let size = (v.base_lots.unsigned_abs() as u128 * max_step as u128 / 10_000) as u64 / 2;
    let (edge, _) = band(reduce_long, v.mark, slippage as u64);
    let res = f.send(vec![f.rescue_ix(size, edge), f.rescue_ix(size, edge)]).map(|_| ());
    assert_custom(res, f.env.idl.err("CooldownActive"));
    // Atomic: the first rescue rolled back with the second.
    assert_eq!(f.env.protection(&f.protection()).unwrap().rescues, 0);
    assert_eq!(f.view(0).base_lots, v.base_lots);
}

#[test]
fn i3_healthy_account_cannot_be_rescued() {
    // The snapshot policy as stored (no trigger change): a rescue only pays on a real risk.
    let Some(mut f) = Fork::load() else { return };
    let p = f.env.protection(&f.protection()).unwrap();
    let trigger = u16::from_le_bytes([p.policy_bytes[1], p.policy_bytes[2]]);
    let v = f.view(0);
    if score(&v) >= u64::from(trigger) {
        eprintln!("SKIP: snapshot account is at risk (score {} ≥ {trigger})", score(&v));
        return;
    }
    let protection = f.protection();
    f.env.set_rescue_state(&protection, 0, 0, 0, 0);
    let (edge, _) = band(v.base_lots > 0, v.mark, 100);
    assert_custom(f.send(vec![f.rescue_ix(1, edge)]).map(|_| ()), f.env.idl.err("NotAtRisk"));
}

#[test]
fn i4_step_and_window_caps() {
    let Some(mut f) = Fork::load() else { return };
    let (v, _, max_step, slippage) = arm(&mut f);
    let reduce_long = v.base_lots > 0;
    let step = (v.base_lots.unsigned_abs() as u128 * max_step as u128 / 10_000) as u64;
    let (edge, _) = band(reduce_long, v.mark, slippage as u64);
    // One lot over the per-rescue step.
    assert_custom(f.send(vec![f.rescue_ix(step + 1, edge)]).map(|_| ()), f.env.idl.err("StepTooLarge"));
    // A window already used up to max_total_bps: even one lot is refused.
    let p = f.env.protection(&f.protection()).unwrap();
    let max_total = u16::from_le_bytes([p.policy_bytes[9], p.policy_bytes[10]]);
    let protection = f.protection();
    f.env.set_rescue_state(&protection, 0, f.slot, max_total, 0);
    assert_custom(f.send(vec![f.rescue_ix(1, edge)]).map(|_| ()), f.env.idl.err("WindowCapExceeded"));
}

// ------------------------------------------------------------- CancelRiskIncreasing (D-111)

/// One resting limit order: (side is bid, price in ticks, base lots).
type Order = (bool, u64, u64);

impl Fork {
    fn cancel_ix(&self) -> Instruction {
        let a = RescueArgs { kind: 0, symbol: symbol("SOL"), size_lots: 0, limit_price: 0, gti: 1, atb: 1 };
        self.env.rescue_ix(&self.rescuer.pubkey(), &self.rescuer_usdc, &self.protection(), &self.trader(), &self.market, &a)
    }

    /// Sends Phoenix instructions as the trader's position authority. Test setup only: the
    /// snapshot has no resting orders and no owner key, so the trader's `position_authority` (the
    /// Protection PDA) is swapped for a throwaway key, the instructions run with Phoenix's own
    /// builders, and the PDA is swapped back. SECURITY.md limitation 11 discloses this.
    fn as_delegate(&mut self, build: impl Fn(&Fork, &Pubkey) -> Vec<phoenix_rise_ix::types::Instruction>) {
        let k = Keypair::new();
        self.env.svm.airdrop(&k.pubkey(), 1_000_000_000).expect("airdrop");
        let swap = |f: &mut Fork, from: Pubkey, to: Pubkey| {
            let t = f.trader();
            let mut acc = f.env.svm.get_account(&t).expect("trader");
            let hits: Vec<usize> = (0..acc.data.len() - 32).filter(|&i| acc.data[i..i + 32] == from.to_bytes()).collect();
            assert_eq!(hits.len(), 1, "position_authority found exactly once in the trader header");
            acc.data[hits[0]..hits[0] + 32].copy_from_slice(&to.to_bytes());
            f.env.svm.set_account(t, acc).expect("trader");
        };
        let pda = self.protection();
        swap(self, pda, k.pubkey());
        for ix in build(self, &k.pubkey()) {
            let ix = Instruction {
                program_id: from_px(&ix.program_id),
                accounts: ix.accounts.iter().map(|a| AccountMeta { pubkey: from_px(&a.pubkey), is_signer: a.is_signer, is_writable: a.is_writable }).collect(),
                data: ix.data,
            };
            self.env.svm.expire_blockhash();
            let tx = Transaction::new_signed_with_payer(&[ix], Some(&k.pubkey()), &[&k], self.env.svm.latest_blockhash());
            self.env.svm.send_transaction(tx).unwrap_or_else(|e| panic!("as position authority: {:?} {:?}", e.err, e.meta.logs));
        }
        swap(self, k.pubkey(), pda);
    }

    /// Rests limit orders on the snapshot trader (see `as_delegate`).
    fn rest_orders(&mut self, orders: &[Order]) {
        use phoenix_rise_ix::limit_order::{create_place_limit_order_ix, LimitOrderParams};
        use phoenix_rise_ix::types::Side;
        let orders = orders.to_vec();
        self.as_delegate(|f, k| {
            orders
                .iter()
                .map(|&(bid, price, lots)| {
                    let p = LimitOrderParams::builder()
                        .trader(px(k))
                        .trader_account(px(&f.trader()))
                        .perp_asset_map(px(&f.market.perp_asset_map))
                        .orderbook(px(&f.market.orderbook))
                        .spline_collection(px(&f.market.spline_collection))
                        .global_trader_index(f.market.global_trader_index.iter().map(px).collect())
                        .active_trader_buffer(f.market.active_trader_buffer.iter().map(px).collect())
                        .side(if bid { Side::Bid } else { Side::Ask })
                        .price_in_ticks(price)
                        .num_base_lots(lots)
                        .post_only(false)
                        .build()
                        .expect("limit params");
                    create_place_limit_order_ix(p).expect("limit ix")
                })
                .collect()
        });
    }

    /// Cancels the trader's resting orders on one side directly in Phoenix (test control).
    fn cancel_directly(&mut self, bid: bool) {
        use phoenix_rise_ix::cancel_orders::{create_cancel_up_to_ix, CancelUpToParams};
        use phoenix_rise_ix::types::Side;
        self.as_delegate(|f, k| {
            let p = CancelUpToParams::builder()
                .trader(px(k))
                .trader_account(px(&f.trader()))
                .perp_asset_map(px(&f.market.perp_asset_map))
                .orderbook(px(&f.market.orderbook))
                .spline_collection(px(&f.market.spline_collection))
                .global_trader_index(f.market.global_trader_index.iter().map(px).collect())
                .active_trader_buffer(f.market.active_trader_buffer.iter().map(px).collect())
                .side(if bid { Side::Bid } else { Side::Ask })
                .build()
                .expect("cancel params");
            vec![create_cancel_up_to_ix(p).expect("cancel ix")]
        });
    }

    /// Escrow, rescuer USDC, rescues, window: what a refused cancel must leave unchanged.
    fn ledger(&self) -> (u64, u64, u32, u16) {
        let p = self.env.protection(&self.protection()).unwrap();
        (
            token_amount(&self.env.svm, &ata(&self.protection(), &USDC_MINT)).unwrap(),
            token_amount(&self.env.svm, &self.rescuer_usdc).unwrap(),
            p.rescues,
            p.window_reduced_bps,
        )
    }
}

/// Far from the mark so nothing crosses: same side as the position (risk-increasing) and the
/// opposite side (reducing).
fn far_orders(v: &View, lots: u64) -> (Order, Order) {
    let long = v.base_lots > 0;
    let below = (true, v.mark * 8 / 10, lots);
    let above = (false, v.mark * 12 / 10, lots);
    if long { (below, above) } else { (above, below) }
}

#[test]
fn i3_cancel_on_a_healthy_account_is_refused() {
    let Some(mut f) = Fork::load() else { return };
    let v = f.view(0);
    let protection = f.protection();
    f.env.set_rescue_state(&protection, 0, 0, 0, 0); // no cooldown; the real policy trigger stays
    let (same, _) = far_orders(&v, 100);
    f.rest_orders(&[same]);
    let mm = f.view(0).mm;
    let before = f.ledger();
    assert_custom(f.send(vec![f.cancel_ix()]).map(|_| ()), f.env.idl.err("NotAtRisk"));
    assert_eq!(f.view(0).mm, mm, "the order is still there");
    assert_eq!(f.ledger(), before);
}

#[test]
fn cancel_with_nothing_risk_increasing_is_refused() {
    // A cancel that cancels nothing must not pay a bounty or start the cooldown: otherwise anyone
    // could keep the cooldown running and block real rescues.
    let Some(mut f) = Fork::load() else { return };
    let (v, ..) = arm(&mut f);
    let before = f.ledger();
    // No orders at all: Phoenix's CancelUpTo succeeds as a no-op; the Guard refuses.
    assert_custom(f.send(vec![f.cancel_ix()]).map(|_| ()), f.env.idl.err("NothingToCancel"));
    // Only a reducing order on the other side, within the position: it is left alone.
    let (_, other) = far_orders(&v, v.base_lots.unsigned_abs() / 2);
    f.rest_orders(&[other]);
    let mm = f.view(0).mm;
    assert_custom(f.send(vec![f.cancel_ix()]).map(|_| ()), f.env.idl.err("NothingToCancel"));
    assert_eq!(f.view(0).mm, mm);
    assert_eq!(f.ledger(), before);
}

#[test]
fn i1_cancel_removes_only_risk_increasing_orders_pays_and_cools_down() {
    let Some(mut f) = Fork::load() else { return };
    let (v, ..) = arm(&mut f);
    let abs = v.base_lots.unsigned_abs();
    // An order on the other side, larger than the position, must survive the cancel. Phoenix adds
    // no margin for it here, so the witness is the trader account: after the cancel it must be
    // byte-identical to the other-side-only state, and (control) cancelling that order directly
    // afterwards must take it back to the no-order state.
    let (same, other) = far_orders(&v, 100);
    let other = (other.0, other.1, abs + 500);
    // Two risk-increasing orders at different prices: one cancel must take both.
    let same2 = (same.0, if same.0 { same.1 - 50 } else { same.1 + 50 }, 70);
    let trader = f.trader();
    let bytes = |f: &Fork| f.env.svm.get_account(&trader).unwrap().data;
    let mm_none = f.view(0).mm;
    let none_bytes = bytes(&f);
    f.rest_orders(&[other]);
    let after_other = f.view(0);
    let other_bytes = bytes(&f);
    assert_ne!(other_bytes, none_bytes, "the other-side order is recorded on the trader");
    f.rest_orders(&[same]);
    let one = f.view(0).mm;
    f.rest_orders(&[same2]);
    let pre = f.view(0);
    assert!(one > after_other.mm && pre.mm > one, "each same-side order adds maintenance margin");
    let (escrow0, paid0, rescues0, window0) = f.ledger();
    let p0 = f.env.protection(&f.protection()).unwrap();

    let cu = f.send(vec![f.cancel_ix()]).unwrap_or_else(|e| panic!("cancel: {e}"));
    let post = f.view(0);
    let (escrow1, paid1, rescues1, window1) = f.ledger();
    let p1 = f.env.protection(&f.protection()).unwrap();
    println!(
        "cancel: {cu} CU | mm none {mm_none} other-side {} +1 same {one} +2 same {} → {} | score {} → {} | bounty {}",
        after_other.mm, pre.mm, post.mm, score(&pre), score(&post), paid1 - paid0
    );
    // Both risk-increasing orders went, and only those: margin and trader state are back to
    // exactly the other-side-only values.
    assert_eq!(post.mm, after_other.mm);
    assert_eq!(bytes(&f), other_bytes, "trader state is the other-side-only state");
    // I1: nothing traded; collateral untouched.
    assert_eq!((post.base_lots, post.value, post.eff), (pre.base_lots, pre.value, pre.eff));
    // I5: one bounty, from escrow to the rescuer only; no window budget used.
    assert!(paid1 > paid0);
    assert_eq!(escrow0 - escrow1, paid1 - paid0);
    assert_eq!(p1.total_bounty_paid - p0.total_bounty_paid, paid1 - paid0);
    assert_eq!((rescues1, window1), (rescues0 + 1, window0));
    assert_eq!(p1.total_reduced_notional, p0.total_reduced_notional);
    // I8: a second cancel in the same slot is refused by the cooldown.
    f.rest_orders(&[same]);
    assert_custom(f.send(vec![f.cancel_ix()]).map(|_| ()), f.env.idl.err("CooldownActive"));
    // Control: the other-side order was really still resting. Clearing both sides directly in
    // Phoenix returns the trader to its no-order state.
    f.cancel_directly(same.0);
    f.cancel_directly(other.0);
    assert_eq!(bytes(&f), none_bytes, "control: the other-side order was resting until now");
}

#[test]
fn reduce_only_cu_with_a_resting_order() {
    // Hawkeye views get dearer with resting orders; a ReduceOnly rescue must still land, and its
    // CU is what rescuers should budget for (D-111 amendment).
    let Some(mut f) = Fork::load() else { return };
    let (v, _, max_step, slippage) = arm(&mut f);
    let (_, other) = far_orders(&v, 100);
    f.rest_orders(&[other]);
    let size = (v.base_lots.unsigned_abs() as u128 * max_step as u128 / 10_000) as u64;
    let (edge, _) = band(v.base_lots > 0, v.mark, slippage as u64);
    let cu = f.send(vec![f.rescue_ix(size, edge)]).unwrap_or_else(|e| panic!("reduce with a resting order: {e}"));
    println!("reduce-only with 1 resting order: {cu} CU");
}

// ---------- Protocol fee (D-112) ----------

impl Fork {
    /// Sets `Config.protocol_fee_bps` in place and makes sure the admin's USDC ATA exists; returns
    /// the treasury. Test setup only: the snapshot Config's admin key is not ours, so the fee is
    /// written directly instead of through `set_protocol_fee` (admin.rs covers the setter).
    fn set_fee_bps(&mut self, bps: u16) -> Pubkey {
        let mut cfg = self.env.svm.get_account(&config_pda()).expect("config");
        cfg.data[45..47].copy_from_slice(&bps.to_le_bytes());
        let admin = Pubkey::try_from(&cfg.data[8..40]).unwrap();
        self.env.svm.set_account(config_pda(), cfg).unwrap();
        let treasury = ata(&admin, &USDC_MINT);
        if token_amount(&self.env.svm, &treasury).is_none() {
            self.env.set_token_account(treasury, &admin, 0);
        }
        treasury
    }

    fn reduce_ix_with(&self, size: u64, limit: u64, treasury: Option<&Pubkey>) -> Instruction {
        let mut ix = self.rescue_ix(size, limit);
        ix.accounts.extend(treasury.map(|t| AccountMeta::new(*t, false)));
        ix
    }

    /// Policy bounty_base and bounty_cap (USDC atoms).
    fn bounty_base_cap(&self) -> (u64, u64) {
        let p = self.env.protection(&self.protection()).unwrap().policy_bytes;
        let rd = |o: usize| u64::from_le_bytes(p[o..o + 8].try_into().unwrap());
        (rd(17), rd(27))
    }
}

/// One `ReduceOnly` at the band edge, with or without a fee. Returns (escrow debit, rescuer, treasury, total_bounty_paid).
fn reduce_with_fee(fee_bps: u16) -> Option<(u64, u64, u64, u64)> {
    let mut f = Fork::load()?;
    let (v, _, max_step, slippage) = arm(&mut f);
    let size = (v.base_lots.unsigned_abs() as u128 * max_step as u128 / 10_000) as u64;
    let (edge, _) = band(v.base_lots > 0, v.mark, slippage as u64);
    let treasury = (fee_bps > 0).then(|| f.set_fee_bps(fee_bps));
    let (escrow0, ..) = f.ledger();
    let cu = f.send(vec![f.reduce_ix_with(size, edge, treasury.as_ref())]).unwrap_or_else(|e| panic!("rescue with fee {fee_bps}: {e}"));
    println!("reduce with fee {fee_bps} bps: {cu} CU");
    let (escrow1, paid, ..) = f.ledger();
    let fee = treasury.map_or(0, |t| token_amount(&f.env.svm, &t).unwrap());
    let total = f.env.protection(&f.protection()).unwrap().total_bounty_paid;
    // The event reports the escrow debit as `bounty` and the treasury share as `protocol_fee`.
    assert_eq!(f.rescue_event(), (escrow0 - escrow1, fee), "RescueExecuted (bounty, protocol_fee)");
    Some((escrow0 - escrow1, paid, fee, total))
}

#[test]
fn i5_protocol_fee_refusals_leave_the_ledger_untouched() {
    let Some(mut f) = Fork::load() else { return };
    let (v, _, max_step, slippage) = arm(&mut f);
    let size = (v.base_lots.unsigned_abs() as u128 * max_step as u128 / 10_000) as u64;
    let (edge, _) = band(v.base_lots > 0, v.mark, slippage as u64);
    let treasury = f.set_fee_bps(1_000);
    let before = (f.ledger(), f.view(0).base_lots);
    let code = f.env.idl.err("InvalidTreasury");
    assert_custom(f.send(vec![f.reduce_ix_with(size, edge, None)]).map(|_| ()), code);
    let own = f.rescuer_usdc;
    assert_custom(f.send(vec![f.reduce_ix_with(size, edge, Some(&own))]).map(|_| ()), code);
    assert_eq!((f.ledger(), f.view(0).base_lots), before, "nothing traded, nothing paid");
    assert_eq!(token_amount(&f.env.svm, &treasury), Some(0));
}

#[test]
fn i5_protocol_fee_is_a_share_of_the_bounty_not_an_extra_charge() {
    let Some((debit0, paid0, fee0, total0)) = reduce_with_fee(0) else { return };
    let (debit, paid, fee, total) = reduce_with_fee(1_000).unwrap();
    println!("reduce: fee 0 → rescuer {paid0} | fee 10% → rescuer {paid} + treasury {fee} (escrow debit {debit0} / {debit})");
    assert_eq!(fee0, 0);
    assert_eq!((debit0, total0), (paid0, paid0), "without a fee the rescuer gets the whole bounty");
    // The owner pays exactly the same; the fee comes out of the rescuer's bounty.
    assert_eq!(debit, debit0);
    assert_eq!(paid + fee, debit);
    assert_eq!(fee, debit * 1_000 / 10_000);
    assert!(fee > 0);
    assert_eq!(total, debit, "total_bounty_paid counts the escrow debit");
}

#[test]
fn i5_protocol_fee_on_a_cancel_bounded_by_the_escrow() {
    // CancelRiskIncreasing pays bounty_base; an escrow of 19 atoms bounds it to 19, and the 10%
    // fee floors to 1, so the rescuer gets 18.
    let Some(mut f) = Fork::load() else { return };
    let (v, ..) = arm(&mut f);
    let (same, _) = far_orders(&v, 100);
    f.rest_orders(&[same]);
    let treasury = f.set_fee_bps(1_000);
    let (base, cap) = f.bounty_base_cap();
    let escrow = ata(&f.protection(), &USDC_MINT);
    let protection = f.protection();
    f.env.set_token_account(escrow, &protection, 19);
    let gross = base.min(cap).min(19);
    let mut ix = f.cancel_ix();
    ix.accounts.push(AccountMeta::new(treasury, false));
    f.send(vec![ix]).unwrap_or_else(|e| panic!("cancel with fee: {e}"));
    let fee = gross * 1_000 / 10_000;
    assert_eq!(token_amount(&f.env.svm, &escrow), Some(19 - gross));
    assert_eq!(token_amount(&f.env.svm, &treasury), Some(fee));
    assert_eq!(token_amount(&f.env.svm, &f.rescuer_usdc), Some(gross - fee));
    println!("cancel: base {base} cap {cap} escrow 19 → bounty {gross}: rescuer {} treasury {fee}", gross - fee);
}

// ---------- I6, Phoenix half: the owner revokes the Guard in Phoenix ----------

impl Fork {
    /// Phoenix `DelegateTrader` signed as `wallet`, built with phoenix-rise's own builder. The
    /// snapshot owner's key is not ours, so signature checks are off for this transaction only:
    /// the signature is assumed, and Phoenix still checks that the signer is the trader's
    /// authority (see the stranger case). SECURITY.md limitation 11.
    fn delegate_trader(&mut self, wallet: &Pubkey, new_authority: &Pubkey) -> Result<(), String> {
        use phoenix_rise_ix::delegate_trader::{create_delegate_trader_ix, DelegateTraderParams};
        let p = DelegateTraderParams::builder()
            .trader_wallet(px(wallet))
            .trader_account(px(&self.trader()))
            .new_position_authority(px(new_authority))
            .build()
            .expect("delegate params");
        let ix = create_delegate_trader_ix(p).expect("delegate ix");
        let ix = Instruction {
            program_id: from_px(&ix.program_id),
            accounts: ix.accounts.iter().map(|a| AccountMeta { pubkey: from_px(&a.pubkey), is_signer: a.is_signer, is_writable: a.is_writable }).collect(),
            data: ix.data,
        };
        let svm = std::mem::replace(&mut self.env.svm, LiteSVM::new());
        self.env.svm = svm.with_sigverify(false);
        self.env.svm.expire_blockhash();
        let payer = self.rescuer.insecure_clone();
        let mut tx = Transaction::new_with_payer(&[ix], Some(&payer.pubkey()));
        tx.partial_sign(&[&payer], self.env.svm.latest_blockhash());
        let res = self.env.svm.send_transaction(tx).map(|_| ()).map_err(|f| format!("{:?} | logs: {:?}", f.err, f.meta.logs));
        let svm = std::mem::replace(&mut self.env.svm, LiteSVM::new());
        self.env.svm = svm.with_sigverify(true);
        res
    }

    fn position_authority(&self) -> Pubkey {
        let d = self.env.svm.get_account(&self.trader()).unwrap().data;
        Pubkey::try_from(&d[120..152]).unwrap()
    }
}

#[test]
fn i6_owner_revokes_in_phoenix_then_rescue_fails() {
    let Some(mut f) = Fork::load() else { return };
    let (v, _, max_step, slippage) = arm(&mut f);
    let size = (v.base_lots.unsigned_abs() as u128 * max_step as u128 / 10_000) as u64;
    let (edge, _) = band(v.base_lots > 0, v.mark, slippage as u64);
    let owner = f.env.protection(&f.protection()).unwrap().owner;
    let pda = f.protection();
    assert_eq!(f.position_authority(), pda, "protected: the Guard PDA is the position authority");

    // Sig-verify off does not let just anyone revoke: Phoenix checks the authority.
    let stranger = Pubkey::new_unique();
    let s = f.delegate_trader(&stranger, &stranger);
    println!("stranger delegate: {}", s.as_ref().err().map_or("ok".into(), |e| e.chars().take(200).collect::<String>()));
    assert!(s.as_ref().is_err_and(|e| e.contains("IncorrectAuthority")), "a stranger cannot re-delegate");
    assert_eq!(f.position_authority(), pda);

    // The owner takes the position authority back while the Protection is still active.
    f.delegate_trader(&owner, &owner).unwrap_or_else(|e| panic!("owner revokes: {e}"));
    assert_eq!(f.position_authority(), owner);
    assert!(f.env.protection(&pda).unwrap().active, "the Guard still thinks it is protecting");
    let before = (f.ledger(), f.view(0).base_lots);
    let reduce = f.send(vec![f.rescue_ix(size, edge)]);
    // Phoenix refuses the Guard PDA as signer: the CPI fails with IncorrectAuthority.
    assert!(reduce.as_ref().is_err_and(|e| e.contains("IncorrectAuthority")), "rescue after a revoke: {reduce:?}");
    let cancel = f.send(vec![f.cancel_ix()]).map(|_| ());
    assert!(cancel.as_ref().is_err_and(|e| e.contains("IncorrectAuthority")), "cancel after a revoke: {cancel:?}");
    assert_eq!((f.ledger(), f.view(0).base_lots), before, "nothing traded, nothing paid");

    // Control: re-delegating to the Guard makes the same rescue land, so the revoke was the cause.
    f.delegate_trader(&owner, &pda).unwrap_or_else(|e| panic!("owner re-delegates: {e}"));
    f.send(vec![f.rescue_ix(size, edge)]).unwrap_or_else(|e| panic!("control rescue: {e}"));
    assert!(f.view(0).base_lots.unsigned_abs() < v.base_lots.unsigned_abs());
}
