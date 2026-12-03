//! M1: owner instructions + POLICY_BOUNDS, in LiteSVM against the built `ripcord_guard.so`.
//! Run: `anchor build && cargo test -p ripcord-guard --test m1_owner` (WSL, from programs/).

mod common;

use common::*;
use solana_signer::Signer;

#[test]
fn initialize_config_only_once() {
    let mut env = Env::new();
    // Config already exists: the system program refuses to create it again (AccountAlreadyInUse = 0).
    assert_custom(env.initialize_config(10, 0), 0);
}

#[test]
fn create_protection_stores_state_and_escrow() {
    let mut env = Env::new();
    let user = env.user(0);
    let (trader, protection) = env.create_protection(&user, &balanced()).expect("create");

    let p = env.protection(&protection).expect("protection exists");
    assert_eq!(p.owner, user.kp.pubkey());
    assert_eq!(p.trader, trader);
    assert_eq!((p.pda_index, p.subaccount_index), (0, 0));
    assert!(p.active);
    assert_eq!((p.rescues, p.last_rescue_slot, p.window_reduced_bps), (0, 0, 0));
    assert_eq!((p.total_bounty_paid, p.total_reduced_notional), (0, 0));
    let mut want = Vec::new();
    balanced().encode(&mut want);
    assert_eq!(p.policy_bytes, want);

    let escrow = ata(&protection, &USDC_MINT);
    assert_eq!(token_amount(&env.svm, &escrow), Some(0));
    let raw = env.svm.get_account(&escrow).expect("escrow");
    assert_eq!(&raw.data[32..64], protection.as_ref(), "escrow authority = Protection PDA");
}

#[test]
fn create_protection_rejects_wrong_trader() {
    // I2: the trader must be the Phoenix PDA of (owner, pda_index, subaccount_index).
    let mut env = Env::new();
    let user = env.user(0);
    let owner = user.kp.pubkey();
    let other_index = trader_pda(&owner, 1, 0);
    let ix = env.create_protection_ix(&owner, &other_index, &balanced(), 0, 0);
    assert_custom(env.send(ix, &[&user.kp]), env.idl.err("TraderMismatch"));

    let someone_else = trader_pda(&solana_pubkey::Pubkey::new_unique(), 0, 0);
    let ix = env.create_protection_ix(&owner, &someone_else, &balanced(), 0, 0);
    assert_custom(env.send(ix, &[&user.kp]), env.idl.err("TraderMismatch"));
}

#[test]
fn create_protection_validates_policy() {
    let mut env = Env::new();
    let user = env.user(0);
    let mut bad = balanced();
    bad.target_score = bad.trigger_score;
    assert_custom(env.create_protection(&user, &bad).map(|_| ()), env.idl.err("TargetNotBelowTrigger"));
    let mut bad = balanced();
    bad.max_step_bps = 400;
    assert_custom(env.create_protection(&user, &bad).map(|_| ()), env.idl.err("PolicyOutOfBounds"));
}

#[test]
fn create_protection_tolerates_precreated_escrow_ata() {
    // ATA creation is permissionless: a griefer's pre-created escrow must not block the owner.
    let mut env = Env::new();
    let user = env.user(0);
    let owner = user.kp.pubkey();
    let protection = protection_pda(&owner, &trader_pda(&owner, 0, 0));
    env.set_token_account(ata(&protection, &USDC_MINT), &protection, 0);
    env.create_protection(&user, &balanced()).expect("create with existing ATA");
}

/// Every POLICY_BOUNDS edge, on-chain through `update_policy`: lo and hi pass, lo-1 and hi+1 fail.
#[test]
fn policy_bounds_enforced_on_chain() {
    let mut env = Env::new();
    let user = env.user(0);
    let (_, protection) = env.create_protection(&user, &balanced()).expect("create");
    let oob = env.idl.err("PolicyOutOfBounds");
    let owner = user.kp.pubkey();

    type Set = fn(&mut Policy, u64);
    // (name, lo, hi, setter). Other fields stay balanced(); for trigger/target the partner is
    // moved so `target < trigger` and `max_step <= max_total` keep holding.
    let cases: Vec<(&str, u64, u64, Set)> = vec![
        ("trigger_score", 300, 980, |p, v| {
            p.trigger_score = v as u16;
            p.target_score = 100;
        }),
        ("target_score", 100, 950, |p, v| {
            p.target_score = v as u16;
            p.trigger_score = 980;
        }),
        ("min_improvement", 10, 500, |p, v| p.min_improvement = v as u16),
        ("max_step_bps", 500, 5000, |p, v| {
            p.max_step_bps = v as u16;
            p.max_total_bps = 10_000;
        }),
        ("max_total_bps", 500, 10_000, |p, v| {
            p.max_total_bps = v as u16;
            p.max_step_bps = 500;
        }),
        ("cooldown_slots", 5, 10_000, |p, v| p.cooldown_slots = v as u32),
        ("max_slippage_bps", 10, 500, |p, v| p.max_slippage_bps = v as u16),
        ("bounty_bps", 0, 100, |p, v| p.bounty_bps = v as u16),
    ];
    for (name, lo, hi, set) in cases {
        for (v, ok) in [(lo, true), (hi, true), (lo.wrapping_sub(1), false), (hi + 1, false)] {
            if v == u64::MAX {
                continue; // lo = 0: nothing below it
            }
            let mut p = balanced();
            set(&mut p, v);
            let ix = env.update_policy_ix(&owner, &protection, &p);
            let res = env.send(ix, &[&user.kp]);
            if ok {
                res.unwrap_or_else(|e| panic!("{name}={v} should pass: {e}"));
            } else {
                let e = res.expect_err(&format!("{name}={v} should fail"));
                assert!(e.contains(&format!("Custom({oob})")), "{name}={v}: {e}");
            }
        }
    }

    // Guard-only cross-field rules (not in policy.ts POLICY_BOUNDS; flagged to D in STATUS).
    let mut p = balanced();
    p.max_step_bps = 3000;
    p.max_total_bps = 2000;
    assert_custom(env.send(env.update_policy_ix(&owner, &protection, &p), &[&user.kp]), oob);
    let mut p = balanced();
    p.bounty_base = p.bounty_cap + 1;
    assert_custom(env.send(env.update_policy_ix(&owner, &protection, &p), &[&user.kp]), oob);
    let mut p = balanced();
    p.target_score = 800;
    assert_custom(
        env.send(env.update_policy_ix(&owner, &protection, &p), &[&user.kp]),
        env.idl.err("TargetNotBelowTrigger"),
    );
    // Mode::Paused is a valid policy.
    let mut p = balanced();
    p.mode = 2;
    env.send(env.update_policy_ix(&owner, &protection, &p), &[&user.kp]).expect("paused mode");
    let mut want = Vec::new();
    p.encode(&mut want);
    assert_eq!(env.protection(&protection).unwrap().policy_bytes, want);
}

/// Rust `bounds` must equal `POLICY_BOUNDS` in packages/shared/src/policy.ts.
#[test]
fn policy_bounds_match_shared_ts() {
    use ripcord_guard::constants::bounds as b;
    let ts = std::fs::read_to_string(crate_dir().join("../../packages/shared/src/policy.ts")).expect("policy.ts");
    let block = ts.split("POLICY_BOUNDS").nth(1).expect("POLICY_BOUNDS block");
    let block = &block[..block.find("} as const").expect("block end")];
    let get = |key: &str| -> (u64, u64) {
        let line = block.lines().find(|l| l.trim_start().starts_with(&format!("{key}:"))).unwrap_or_else(|| panic!("{key} missing"));
        let inner = &line[line.find('[').unwrap() + 1..line.find(']').unwrap()];
        let n: Vec<u64> = inner.split(',').map(|s| s.trim().replace('_', "").parse().expect("number")).collect();
        (n[0], n[1])
    };
    let w = |(a, c): (u16, u16)| (a as u64, c as u64);
    assert_eq!(get("triggerScore"), w(b::TRIGGER_SCORE));
    assert_eq!(get("targetScore"), w(b::TARGET_SCORE));
    assert_eq!(get("minImprovement"), w(b::MIN_IMPROVEMENT));
    assert_eq!(get("maxStepBps"), w(b::MAX_STEP_BPS));
    assert_eq!(get("maxTotalBps"), w(b::MAX_TOTAL_BPS));
    assert_eq!(get("cooldownSlots"), (b::COOLDOWN_SLOTS.0 as u64, b::COOLDOWN_SLOTS.1 as u64));
    assert_eq!(get("maxSlippageBps"), w(b::MAX_SLIPPAGE_BPS));
    assert_eq!(get("bountyBps"), w(b::BOUNTY_BPS));
}

#[test]
fn fund_and_withdraw_escrow() {
    let mut env = Env::new();
    let user = env.user(10_000_000);
    let (_, protection) = env.create_protection(&user, &balanced()).expect("create");
    let owner = user.kp.pubkey();
    let escrow = ata(&protection, &USDC_MINT);

    let ix = env.escrow_ix("fund_escrow", &owner, &user.usdc, &protection, 2_000_000);
    env.send(ix, &[&user.kp]).expect("fund");
    assert_eq!(token_amount(&env.svm, &escrow), Some(2_000_000));
    assert_eq!(token_amount(&env.svm, &user.usdc), Some(8_000_000));

    let inv = env.idl.err("InvalidAmount");
    assert_custom(env.send(env.escrow_ix("fund_escrow", &owner, &user.usdc, &protection, 0), &[&user.kp]), inv);
    assert_custom(env.send(env.escrow_ix("withdraw_escrow", &owner, &user.usdc, &protection, 0), &[&user.kp]), inv);
    assert_custom(
        env.send(env.escrow_ix("withdraw_escrow", &owner, &user.usdc, &protection, 2_000_001), &[&user.kp]),
        env.idl.err("InsufficientEscrow"),
    );

    env.send(env.escrow_ix("withdraw_escrow", &owner, &user.usdc, &protection, 1_500_000), &[&user.kp])
        .expect("withdraw");
    assert_eq!(token_amount(&env.svm, &escrow), Some(500_000));
    assert_eq!(token_amount(&env.svm, &user.usdc), Some(9_500_000));
}

#[test]
fn stranger_cannot_touch_someone_elses_protection() {
    // I2 / I5: only the owner can move escrow or change the protection.
    let mut env = Env::new();
    let user = env.user(10_000_000);
    let (_, protection) = env.create_protection(&user, &balanced()).expect("create");
    let ix = env.escrow_ix("fund_escrow", &user.kp.pubkey(), &user.usdc, &protection, 2_000_000);
    env.send(ix, &[&user.kp]).expect("fund");

    let thief = env.user(0);
    let t = thief.kp.pubkey();
    let codes = [ANCHOR_CONSTRAINT_HAS_ONE, ANCHOR_CONSTRAINT_SEEDS];
    assert_custom_any(env.send(env.escrow_ix("withdraw_escrow", &t, &thief.usdc, &protection, 1), &[&thief.kp]), &codes);
    assert_custom_any(env.send(env.update_policy_ix(&t, &protection, &balanced()), &[&thief.kp]), &codes);
    assert_custom_any(env.send(env.set_active_ix(&t, &protection, false), &[&thief.kp]), &codes);
    assert_custom_any(env.send(env.close_protection_ix(&t, &thief.usdc, &protection), &[&thief.kp]), &codes);

    assert_eq!(token_amount(&env.svm, &ata(&protection, &USDC_MINT)), Some(2_000_000));
    assert_eq!(token_amount(&env.svm, &thief.usdc), Some(0));
    assert!(env.protection(&protection).unwrap().active);
}

#[test]
fn set_active_toggles() {
    let mut env = Env::new();
    let user = env.user(0);
    let (_, protection) = env.create_protection(&user, &balanced()).expect("create");
    let owner = user.kp.pubkey();
    env.send(env.set_active_ix(&owner, &protection, false), &[&user.kp]).expect("off");
    assert!(!env.protection(&protection).unwrap().active);
    env.send(env.set_active_ix(&owner, &protection, true), &[&user.kp]).expect("on");
    assert!(env.protection(&protection).unwrap().active);
}

#[test]
fn close_returns_escrow_and_rent() {
    let mut env = Env::new();
    let user = env.user(10_000_000);
    let (_, protection) = env.create_protection(&user, &balanced()).expect("create");
    let owner = user.kp.pubkey();
    env.send(env.escrow_ix("fund_escrow", &owner, &user.usdc, &protection, 3_000_000), &[&user.kp])
        .expect("fund");

    let lamports_before = env.svm.get_account(&owner).unwrap().lamports;
    env.send(env.close_protection_ix(&owner, &user.usdc, &protection), &[&user.kp]).expect("close");

    assert_eq!(token_amount(&env.svm, &user.usdc), Some(10_000_000), "escrow returned");
    assert!(env.protection(&protection).is_none(), "protection closed");
    assert_eq!(token_amount(&env.svm, &ata(&protection, &USDC_MINT)), None, "escrow ATA closed");
    let lamports_after = env.svm.get_account(&owner).unwrap().lamports;
    assert!(lamports_after > lamports_before, "rent returned (net of fee)");
}

#[test]
fn owner_can_exit_when_guard_paused() {
    // I6 (owner half): set_active and close_protection work with the global kill switch on and
    // the protection inactive; then the owner can protect the same trader again.
    let mut env = Env::new();
    let user = env.user(10_000_000);
    let (_, protection) = env.create_protection(&user, &balanced()).expect("create");
    let owner = user.kp.pubkey();
    env.send(env.escrow_ix("fund_escrow", &owner, &user.usdc, &protection, 1_000_000), &[&user.kp])
        .expect("fund");

    env.set_config_paused(true);
    env.send(env.set_active_ix(&owner, &protection, false), &[&user.kp]).expect("deactivate while paused");
    env.send(env.escrow_ix("withdraw_escrow", &owner, &user.usdc, &protection, 400_000), &[&user.kp])
        .expect("withdraw while paused");
    env.send(env.close_protection_ix(&owner, &user.usdc, &protection), &[&user.kp]).expect("close while paused");
    assert_eq!(token_amount(&env.svm, &user.usdc), Some(10_000_000));

    env.set_config_paused(false);
    env.create_protection(&user, &balanced()).expect("re-create after close");
    assert!(env.protection(&protection).unwrap().active);
}
