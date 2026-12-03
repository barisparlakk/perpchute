//! SPEC §5.5 invariants I6 and I8 on LiteSVM, without Phoenix.
//!
//! The rescue state a past rescue leaves (last slot, window, counter) is written directly, and
//! the Phoenix accounts are Phoenix-owned placeholders. Every check these tests exercise runs
//! before the first CPI in `rescue`, so no Phoenix or Hawkeye binary is needed: a rescue that
//! gets past the gate under test stops at `MarketMismatch` (the placeholder orderbook), which
//! proves the gate opened. The full rescue path with the real Phoenix binaries is in
//! `fork_snapshot.rs`.

mod common;

use common::*;
use solana_keypair::Keypair;
use solana_pubkey::Pubkey;
use solana_signer::Signer;

struct Setup {
    env: Env,
    user: User,
    trader: Pubkey,
    protection: Pubkey,
    rescuer: Keypair,
    rescuer_usdc: Pubkey,
    market: PhoenixMarket,
}

fn setup(policy: &Policy) -> Setup {
    let mut env = Env::new(); // Config.min_cooldown_slots = 10
    let user = env.user(10_000_000);
    let (trader, protection) = env.create_protection(&user, policy).expect("create");
    let owner = user.kp.pubkey();
    env.send(env.escrow_ix("fund_escrow", &owner, &user.usdc, &protection, 2_000_000), &[&user.kp])
        .expect("fund");
    let rescuer = Keypair::new();
    env.svm.airdrop(&rescuer.pubkey(), 1_000_000_000).expect("airdrop");
    let rescuer_usdc = ata(&rescuer.pubkey(), &USDC_MINT);
    env.set_token_account(rescuer_usdc, &rescuer.pubkey(), 0);
    let market = env.dummy_market();
    Setup { env, user, trader, protection, rescuer, rescuer_usdc, market }
}

fn args() -> RescueArgs {
    RescueArgs { kind: 1, symbol: symbol("SOL"), size_lots: 10, limit_price: 1, gti: 1, atb: 1 }
}

impl Setup {
    fn rescue(&mut self) -> Result<(), String> {
        let ix = self.env.rescue_ix(
            &self.rescuer.pubkey(),
            &self.rescuer_usdc,
            &self.protection,
            &self.trader,
            &self.market,
            &args(),
        );
        let r = self.rescuer.insecure_clone();
        self.env.send(ix, &[&r])
    }
    fn err(&self, name: &str) -> u32 {
        self.env.idl.err(name)
    }
}

// ------------------------------------------------------------------------------------------ I8

#[test]
fn i8_duplicate_rescue_blocked_by_cooldown() {
    // balanced(): policy cooldown 25 > config floor 10 → 25 slots.
    let mut s = setup(&balanced());
    let last = 1_000;
    s.env.set_rescue_state(&s.protection, last, last, 2500, 1);
    let cooldown = s.err("CooldownActive");
    let opened = s.err("MarketMismatch");

    for slot in [last, last + 1, last + 24] {
        s.env.warp(slot);
        assert_custom(s.rescue(), cooldown);
    }
    s.env.warp(last + 25);
    assert_custom(s.rescue(), opened);
    // The rejected attempts changed nothing.
    let p = s.env.protection(&s.protection).unwrap();
    assert_eq!((p.last_rescue_slot, p.rescues, p.window_reduced_bps), (last, 1, 2500));
}

#[test]
fn i8_config_floor_overrides_a_shorter_policy_cooldown() {
    // Policy cooldown 5 (the POLICY_BOUNDS minimum) under a Config floor of 10 → 10 slots.
    let mut p = balanced();
    p.cooldown_slots = 5;
    let mut s = setup(&p);
    let last = 5_000;
    s.env.set_rescue_state(&s.protection, last, last, 0, 3);
    let cooldown = s.err("CooldownActive");
    s.env.warp(last + 5);
    assert_custom(s.rescue(), cooldown);
    s.env.warp(last + 9);
    assert_custom(s.rescue(), cooldown);
    s.env.warp(last + 10);
    assert_custom(s.rescue(), s.err("MarketMismatch"));
}

#[test]
fn i8_cooldown_cannot_be_set_to_zero() {
    // Same-slot duplicates are impossible only while every cooldown is ≥ 1 slot: the policy
    // minimum is 5 on-chain, whatever the Config floor.
    let mut s = setup(&balanced());
    let owner = s.user.kp.pubkey();
    for c in [0u32, 4] {
        let mut p = balanced();
        p.cooldown_slots = c;
        let ix = s.env.update_policy_ix(&owner, &s.protection, &p);
        assert_custom(s.env.send(ix, &[&s.user.kp]), s.err("PolicyOutOfBounds"));
    }
}

#[test]
fn i8_counter_and_slot_in_the_future_fail_closed() {
    // A last_rescue_slot ahead of the clock (impossible in practice) must not underflow into
    // a huge elapsed value: the subtraction is checked and the rescue fails.
    let mut s = setup(&balanced());
    s.env.set_rescue_state(&s.protection, 9_999, 9_999, 0, 1);
    s.env.warp(100);
    assert_custom(s.rescue(), s.err("MathOverflow"));
}

#[test]
fn i8_first_rescue_has_no_cooldown_and_gates_run_in_order() {
    // rescues == 0: the cooldown does not apply; the request reaches the market check.
    let mut s = setup(&balanced());
    s.env.warp(3);
    assert_custom(s.rescue(), s.err("MarketMismatch"));
}

// ------------------------------------------------------------------------------------------ I6

/// Every state a Protection can be in when the owner wants out.
#[derive(Debug, Clone, Copy)]
enum State {
    Fresh,
    MidCooldown,
    WindowExhausted,
    ModePaused,
    Inactive,
    GuardPaused,
    EmptyEscrow,
    Everything,
}

const STATES: [State; 8] = [
    State::Fresh,
    State::MidCooldown,
    State::WindowExhausted,
    State::ModePaused,
    State::Inactive,
    State::GuardPaused,
    State::EmptyEscrow,
    State::Everything,
];

fn enter(s: &mut Setup, st: State) {
    let owner = s.user.kp.pubkey();
    s.env.warp(10_000);
    let all = matches!(st, State::Everything);
    if all || matches!(st, State::MidCooldown) {
        s.env.set_rescue_state(&s.protection, 9_999, 9_990, 2500, 1);
    }
    if all || matches!(st, State::WindowExhausted) {
        s.env.set_rescue_state(&s.protection, 9_000, 9_000, 7500, 3);
    }
    if all || matches!(st, State::ModePaused) {
        let mut p = balanced();
        p.mode = 2;
        let ix = s.env.update_policy_ix(&owner, &s.protection, &p);
        s.env.send(ix, &[&s.user.kp]).expect("mode paused");
    }
    if all || matches!(st, State::Inactive) {
        let ix = s.env.set_active_ix(&owner, &s.protection, false);
        s.env.send(ix, &[&s.user.kp]).expect("inactive");
    }
    if all || matches!(st, State::EmptyEscrow) {
        let ix = s.env.escrow_ix("withdraw_escrow", &owner, &s.user.usdc, &s.protection, 2_000_000);
        s.env.send(ix, &[&s.user.kp]).expect("empty escrow");
    }
    if all || matches!(st, State::GuardPaused) {
        s.env.set_config_paused(true);
    }
}

#[test]
fn i6_owner_can_always_exit() {
    for st in STATES {
        let mut s = setup(&balanced());
        enter(&mut s, st);
        let owner = s.user.kp.pubkey();
        let kp = s.user.kp.insecure_clone();

        // Stop rescues, change the policy, and take the escrow back, in any state.
        s.env.send(s.env.set_active_ix(&owner, &s.protection, false), &[&kp])
            .unwrap_or_else(|e| panic!("{st:?}: set_active(false): {e}"));
        s.env.send(s.env.set_active_ix(&owner, &s.protection, true), &[&kp])
            .unwrap_or_else(|e| panic!("{st:?}: set_active(true): {e}"));
        s.env.send(s.env.set_active_ix(&owner, &s.protection, false), &[&kp])
            .unwrap_or_else(|e| panic!("{st:?}: set_active(false) again: {e}"));
        let mut p = balanced();
        p.mode = 2;
        s.env.send(s.env.update_policy_ix(&owner, &s.protection, &p), &[&kp])
            .unwrap_or_else(|e| panic!("{st:?}: update_policy: {e}"));
        let escrow = token_amount(&s.env.svm, &ata(&s.protection, &USDC_MINT)).expect("escrow");
        if escrow > 0 {
            s.env.send(s.env.escrow_ix("withdraw_escrow", &owner, &s.user.usdc, &s.protection, escrow), &[&kp])
                .unwrap_or_else(|e| panic!("{st:?}: withdraw: {e}"));
        }
        s.env.send(s.env.close_protection_ix(&owner, &s.user.usdc, &s.protection), &[&kp])
            .unwrap_or_else(|e| panic!("{st:?}: close: {e}"));

        assert!(s.env.protection(&s.protection).is_none(), "{st:?}: protection closed");
        assert_eq!(token_amount(&s.env.svm, &s.user.usdc), Some(10_000_000), "{st:?}: all USDC back");
    }
}

#[test]
fn i6_close_returns_a_non_empty_escrow_in_every_state() {
    // close_protection alone (no withdraw first) sweeps whatever is left.
    for st in STATES {
        let mut s = setup(&balanced());
        enter(&mut s, st);
        let owner = s.user.kp.pubkey();
        let kp = s.user.kp.insecure_clone();
        s.env.send(s.env.close_protection_ix(&owner, &s.user.usdc, &s.protection), &[&kp])
            .unwrap_or_else(|e| panic!("{st:?}: close: {e}"));
        assert!(s.env.protection(&s.protection).is_none(), "{st:?}");
        assert!(s.env.svm.get_account(&ata(&s.protection, &USDC_MINT)).map_or(true, |a| a.lamports == 0), "{st:?}: escrow closed");
        assert_eq!(token_amount(&s.env.svm, &s.user.usdc), Some(10_000_000), "{st:?}");
    }
}

#[test]
fn i6_owner_stop_switches_actually_stop_rescues() {
    // Each owner/admin stop switch rejects a rescue before anything else is looked at, even
    // with the cooldown long past.
    let cases: [(State, &str); 3] = [
        (State::Inactive, "ProtectionInactive"),
        (State::ModePaused, "ProtectionInactive"),
        (State::GuardPaused, "GuardPaused"),
    ];
    for (st, want) in cases {
        let mut s = setup(&balanced());
        enter(&mut s, st);
        s.env.warp(1_000_000);
        let code = s.err(want);
        assert_custom(s.rescue(), code);
    }
}

// ------------------------------------------------------------------------------------- I2 / I5

/// Anchor account-constraint codes (anchor-lang ErrorCode).
const CONSTRAINT_ADDRESS: u32 = 2012;
const CONSTRAINT_TOKEN_OWNER: u32 = 2015;

#[test]
fn i2_rescue_cannot_target_another_trader() {
    // A valid Protection, but a different Phoenix trader account in the `trader` slot.
    let mut s = setup(&balanced());
    s.env.warp(3);
    s.trader = Pubkey::new_unique();
    assert_custom(s.rescue(), CONSTRAINT_ADDRESS);
}

#[test]
fn i5_bounty_only_to_the_rescuers_own_token_account() {
    // `rescuer_usdc` owned by someone else (e.g. the owner's account) is refused up front.
    let mut s = setup(&balanced());
    s.env.warp(3);
    s.rescuer_usdc = s.user.usdc;
    assert_custom(s.rescue(), CONSTRAINT_TOKEN_OWNER);
    // And the escrow cannot be swapped for another token account: it is the Protection's ATA.
    let other = Keypair::new();
    let fake_escrow = ata(&other.pubkey(), &USDC_MINT);
    s.env.set_token_account(fake_escrow, &s.protection, 5_000_000);
    s.rescuer_usdc = ata(&s.rescuer.pubkey(), &USDC_MINT);
    let mut ix = s.env.rescue_ix(&s.rescuer.pubkey(), &s.rescuer_usdc, &s.protection, &s.trader, &s.market, &args());
    ix.accounts[4].pubkey = fake_escrow;
    let r = s.rescuer.insecure_clone();
    assert_custom(s.env.send(ix, &[&r]), 2009); // ConstraintAssociated on `escrow`
}

// ------------------------------------------------------------------- I1: CancelRiskIncreasing

#[test]
fn i1_cancel_kind_cannot_carry_an_order() {
    // kind 0 = CancelRiskIncreasing: a size or a price would be meaningless, so it is refused
    // instead of being ignored. With both unset the request passes the gates (MarketMismatch on
    // the placeholder orderbook). The Phoenix half is in fork_snapshot.rs.
    let mut s = setup(&balanced());
    s.env.warp(3);
    for (size_lots, limit_price, want) in [(10, 0, "InvalidAmount"), (0, 1, "InvalidAmount"), (0, 0, "MarketMismatch")] {
        let a = RescueArgs { kind: 0, symbol: symbol("SOL"), size_lots, limit_price, gti: 1, atb: 1 };
        let ix = s.env.rescue_ix(&s.rescuer.pubkey(), &s.rescuer_usdc, &s.protection, &s.trader, &s.market, &a);
        let r = s.rescuer.insecure_clone();
        let code = s.err(want);
        assert_custom(s.env.send(ix, &[&r]), code);
    }
}
