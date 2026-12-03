//! D-110: `initialize_config` is gated on the program's upgrade authority, and the admin's
//! `set_paused` kill switch; D-112: the protocol fee setter and its treasury. Negative cases first.

mod common;

use common::*;
use litesvm::LiteSVM;
use solana_account::Account;
use solana_instruction::AccountMeta;
use solana_keypair::Keypair;
use solana_pubkey::Pubkey;
use solana_signer::Signer;

/// A fresh SVM with the Guard deployed (upgrade authority as given) and no Config yet.
fn deployed(authority: Option<&Pubkey>) -> Env {
    let mut svm = LiteSVM::new();
    svm.add_program_from_file(PROGRAM_ID, crate_dir().join("../target/deploy/ripcord_guard.so")).unwrap();
    svm.set_account(
        USDC_MINT,
        Account { lamports: 1_000_000_000, data: pack_mint(6), owner: TOKEN_PROGRAM_ID, executable: false, rent_epoch: 0 },
    )
    .unwrap();
    set_upgrade_authority(&mut svm, authority);
    Env::from_svm(svm)
}

fn funded(env: &mut Env) -> Keypair {
    let k = Keypair::new();
    env.svm.airdrop(&k.pubkey(), 1_000_000_000).unwrap();
    k
}

#[test]
fn initialize_config_rejects_anyone_but_the_upgrade_authority() {
    let deployer = Keypair::new();
    let mut env = deployed(Some(&deployer.pubkey()));
    env.svm.airdrop(&deployer.pubkey(), 1_000_000_000).unwrap();
    let code = env.idl.err("NotUpgradeAuthority");

    // A front-runner signs with their own key.
    let attacker = funded(&mut env);
    let ix = env.initialize_config_ix(&attacker.pubkey(), 10, 0);
    assert_custom(env.send(ix, &[&attacker]), code);

    // ...or passes the ProgramData of a program they control (the Guard binary under another ID):
    // the seeds pin the Guard's own ProgramData.
    let other = Pubkey::new_unique();
    let bytes = std::fs::read(crate_dir().join("../target/deploy/ripcord_guard.so")).unwrap();
    env.svm.add_program(other, &bytes).unwrap();
    let other_pd = Pubkey::find_program_address(&[other.as_ref()], &BPF_LOADER_UPGRADEABLE_ID).0;
    let mut pd = env.svm.get_account(&other_pd).unwrap();
    pd.data[12] = 1;
    pd.data[13..45].copy_from_slice(attacker.pubkey().as_ref());
    env.svm.set_account(other_pd, pd).unwrap();
    let mut ix = env.initialize_config_ix(&attacker.pubkey(), 10, 0);
    ix.accounts[1].pubkey = other_pd;
    assert_custom(env.send(ix, &[&attacker]), ANCHOR_CONSTRAINT_SEEDS);
    assert!(env.svm.get_account(&config_pda()).map_or(true, |a| a.data.is_empty()), "no Config yet");

    // The upgrade authority can, once.
    let ix = env.initialize_config_ix(&deployer.pubkey(), 10, 0);
    env.send(ix, &[&deployer]).expect("upgrade authority initialises");
    let cfg = env.svm.get_account(&config_pda()).unwrap();
    assert_eq!(&cfg.data[8..40], deployer.pubkey().as_ref(), "admin = upgrade authority");
    let ix = env.initialize_config_ix(&deployer.pubkey(), 10, 0);
    assert!(env.send(ix, &[&deployer]).is_err(), "only once");
}

#[test]
fn initialize_config_impossible_on_an_immutable_program() {
    let mut env = deployed(None);
    let anyone = funded(&mut env);
    let ix = env.initialize_config_ix(&anyone.pubkey(), 10, 0);
    assert_custom(env.send(ix, &[&anyone]), env.idl.err("NotUpgradeAuthority"));
}

#[test]
fn set_paused_is_admin_only_and_gates_rescue() {
    let mut env = Env::new();
    let not_admin = "NotAdmin";

    // A stranger, and a protection owner, cannot flip it.
    let stranger = funded(&mut env);
    let ix = env.set_paused_ix(&stranger.pubkey(), true);
    assert_custom(env.send(ix, &[&stranger]), env.idl.err(not_admin));
    let user = env.user(10_000_000);
    let (trader, protection) = env.create_protection(&user, &balanced()).unwrap();
    let ix = env.set_paused_ix(&user.kp.pubkey(), true);
    assert_custom(env.send(ix, &[&user.kp]), env.idl.err(not_admin));
    assert_eq!(env.svm.get_account(&config_pda()).unwrap().data[40], 0, "still unpaused");

    // The admin pauses: rescue stops before anything else.
    let rescuer = funded(&mut env);
    let rescuer_usdc = ata(&rescuer.pubkey(), &USDC_MINT);
    env.set_token_account(rescuer_usdc, &rescuer.pubkey(), 0);
    let market = env.dummy_market();
    let args = RescueArgs { kind: 1, symbol: symbol("SOL"), size_lots: 1, limit_price: 1, gti: 1, atb: 1 };
    let admin = env.admin.insecure_clone();
    env.send(env.set_paused_ix(&admin.pubkey(), true), &[&admin]).expect("pause");
    assert_eq!(env.svm.get_account(&config_pda()).unwrap().data[40], 1);
    let ix = env.rescue_ix(&rescuer.pubkey(), &rescuer_usdc, &protection, &trader, &market, &args);
    assert_custom(env.send(ix, &[&rescuer]), env.idl.err("GuardPaused"));

    // Unpause: the same rescue gets past the switch (and stops at the placeholder market).
    env.send(env.set_paused_ix(&admin.pubkey(), false), &[&admin]).expect("unpause");
    let ix = env.rescue_ix(&rescuer.pubkey(), &rescuer_usdc, &protection, &trader, &market, &args);
    assert_custom(env.send(ix, &[&rescuer]), env.idl.err("MarketMismatch"));
}

// ---------- Protocol fee (D-112) ----------

const CONFIG_FEE_OFFSET: usize = 8 + 32 + 1 + 4; // disc, admin, paused, min_cooldown_slots

fn fee_bps(env: &Env) -> u16 {
    let d = env.svm.get_account(&config_pda()).unwrap().data;
    u16::from_le_bytes([d[CONFIG_FEE_OFFSET], d[CONFIG_FEE_OFFSET + 1]])
}

#[test]
fn initialize_config_rejects_a_fee_above_the_cap() {
    let deployer = Keypair::new();
    let mut env = deployed(Some(&deployer.pubkey()));
    env.svm.airdrop(&deployer.pubkey(), 1_000_000_000).unwrap();
    let ix = env.initialize_config_ix(&deployer.pubkey(), 10, 2_001);
    assert_custom(env.send(ix, &[&deployer]), env.idl.err("ProtocolFeeTooHigh"));
    let ix = env.initialize_config_ix(&deployer.pubkey(), 10, 2_000);
    env.send(ix, &[&deployer]).expect("the cap itself is allowed");
    assert_eq!(fee_bps(&env), 2_000);
}

#[test]
fn set_protocol_fee_is_admin_only_and_capped() {
    let mut env = Env::new();
    let stranger = funded(&mut env);
    let ix = env.set_protocol_fee_ix(&stranger.pubkey(), 1_000);
    assert_custom(env.send(ix, &[&stranger]), env.idl.err("NotAdmin"));
    let user = env.user(10_000_000);
    env.create_protection(&user, &balanced()).unwrap();
    let ix = env.set_protocol_fee_ix(&user.kp.pubkey(), 1_000);
    assert_custom(env.send(ix, &[&user.kp]), env.idl.err("NotAdmin"));
    let admin = env.admin.insecure_clone();
    let ix = env.set_protocol_fee_ix(&admin.pubkey(), 2_001);
    assert_custom(env.send(ix, &[&admin]), env.idl.err("ProtocolFeeTooHigh"));
    assert_eq!(fee_bps(&env), 0, "unchanged by every refusal");

    env.send(env.set_protocol_fee_ix(&admin.pubkey(), 2_000), &[&admin]).expect("admin sets the cap");
    assert_eq!(fee_bps(&env), 2_000);
    env.send(env.set_protocol_fee_ix(&admin.pubkey(), 0), &[&admin]).expect("and back to zero");
    assert_eq!(fee_bps(&env), 0);
}

#[test]
fn rescue_with_a_fee_requires_the_admin_treasury() {
    // The treasury check runs before any Phoenix account is read, so the placeholder market is
    // enough: a rescue that passes it stops at MarketMismatch.
    let mut env = Env::new();
    let user = env.user(10_000_000);
    let (trader, protection) = env.create_protection(&user, &balanced()).unwrap();
    let rescuer = funded(&mut env);
    let rescuer_usdc = ata(&rescuer.pubkey(), &USDC_MINT);
    env.set_token_account(rescuer_usdc, &rescuer.pubkey(), 0);
    let market = env.dummy_market();
    let args = RescueArgs { kind: 1, symbol: symbol("SOL"), size_lots: 1, limit_price: 1, gti: 1, atb: 1 };
    let admin = env.admin.insecure_clone();
    let treasury = ata(&admin.pubkey(), &USDC_MINT);
    env.set_token_account(treasury, &admin.pubkey(), 0);
    let rescue = |env: &Env, extra: Option<AccountMeta>| {
        let mut ix = env.rescue_ix(&rescuer.pubkey(), &rescuer_usdc, &protection, &trader, &market, &args);
        ix.accounts.extend(extra);
        ix
    };
    let invalid_treasury = env.idl.err("InvalidTreasury");

    // Fee 0: nothing may follow the Phoenix accounts.
    let ix = rescue(&env, Some(AccountMeta::new(treasury, false)));
    assert_custom(env.send(ix, &[&rescuer]), env.idl.err("InvalidRemainingAccounts"));

    env.send(env.set_protocol_fee_ix(&admin.pubkey(), 1_000), &[&admin]).expect("fee");
    // No treasury: refused, so a rescuer cannot keep the fee by leaving it out.
    let ix = rescue(&env, None);
    assert_custom(env.send(ix, &[&rescuer]), invalid_treasury);
    // The rescuer's own account as the "treasury".
    let ix = rescue(&env, Some(AccountMeta::new(rescuer_usdc, false)));
    assert_custom(env.send(ix, &[&rescuer]), invalid_treasury);
    // The right address, read-only.
    let ix = rescue(&env, Some(AccountMeta::new_readonly(treasury, false)));
    assert_custom(env.send(ix, &[&rescuer]), invalid_treasury);
    // The right address holding another mint's account.
    let other_mint = Pubkey::new_unique();
    env.svm
        .set_account(
            treasury,
            Account { lamports: 2_039_280, data: pack_token_account(&other_mint, &admin.pubkey(), 0), owner: TOKEN_PROGRAM_ID, executable: false, rent_epoch: 0 },
        )
        .unwrap();
    let ix = rescue(&env, Some(AccountMeta::new(treasury, false)));
    assert_custom(env.send(ix, &[&rescuer]), invalid_treasury);
    // The right address, never created.
    env.svm.set_account(treasury, Account::default()).unwrap();
    let ix = rescue(&env, Some(AccountMeta::new(treasury, false)));
    assert_custom(env.send(ix, &[&rescuer]), invalid_treasury);
    assert_eq!(env.protection(&protection).unwrap().rescues, 0);

    // The admin's USDC ATA: the rescue gets past the treasury check.
    env.set_token_account(treasury, &admin.pubkey(), 0);
    let ix = rescue(&env, Some(AccountMeta::new(treasury, false)));
    assert_custom(env.send(ix, &[&rescuer]), env.idl.err("MarketMismatch"));
}
