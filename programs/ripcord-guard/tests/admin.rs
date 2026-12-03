//! D-110: `initialize_config` is gated on the program's upgrade authority, and the admin's
//! `set_paused` kill switch. Negative cases first.

mod common;

use common::*;
use litesvm::LiteSVM;
use solana_account::Account;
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
