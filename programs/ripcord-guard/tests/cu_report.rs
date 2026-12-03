//! Compute units per owner instruction (LiteSVM, one instruction per transaction).
//! `rescue` is measured with the real Phoenix/Hawkeye binaries in `fork_snapshot.rs`.
//! Run: `cargo test -p ripcord-guard --test cu_report -- --nocapture`.

mod common;

use common::*;
use litesvm::LiteSVM;
use solana_keypair::Keypair;
use solana_signer::Signer;

#[test]
fn cu_report() {
    let mut rows: Vec<(&str, u64)> = Vec::new();

    // initialize_config on a fresh SVM (Env::new already runs it once).
    let mut svm = LiteSVM::new();
    svm.add_program_from_file(PROGRAM_ID, crate_dir().join("../target/deploy/ripcord_guard.so")).unwrap();
    let mut fresh = Env::from_svm(svm);
    fresh
        .svm
        .set_account(
            USDC_MINT,
            solana_account::Account { lamports: 1_000_000_000, data: pack_mint(6), owner: TOKEN_PROGRAM_ID, executable: false, rent_epoch: 0 },
        )
        .unwrap();
    let admin = Keypair::new();
    fresh.svm.airdrop(&admin.pubkey(), 1_000_000_000).unwrap();
    set_upgrade_authority(&mut fresh.svm, Some(&admin.pubkey()));
    let ix = fresh.initialize_config_ix(&admin.pubkey(), 10, 0);
    rows.push(("initialize_config", fresh.send_cu(ix, &[&admin]).unwrap()));
    let ix = fresh.set_paused_ix(&admin.pubkey(), true);
    rows.push(("set_paused", fresh.send_cu(ix, &[&admin]).unwrap()));

    let mut env = Env::new();
    let user = env.user(10_000_000);
    let owner = user.kp.pubkey();
    let trader = trader_pda(&owner, 0, 0);
    let protection = protection_pda(&owner, &trader);
    let ix = env.create_protection_ix(&owner, &trader, &balanced(), 0, 0);
    rows.push(("create_protection (creates escrow ATA)", env.send_cu(ix, &[&user.kp]).unwrap()));
    let ix = env.escrow_ix("fund_escrow", &owner, &user.usdc, &protection, 2_000_000);
    rows.push(("fund_escrow", env.send_cu(ix, &[&user.kp]).unwrap()));
    let ix = env.escrow_ix("withdraw_escrow", &owner, &user.usdc, &protection, 500_000);
    rows.push(("withdraw_escrow", env.send_cu(ix, &[&user.kp]).unwrap()));
    let mut p = balanced();
    p.trigger_score = 750;
    let ix = env.update_policy_ix(&owner, &protection, &p);
    rows.push(("update_policy", env.send_cu(ix, &[&user.kp]).unwrap()));
    let ix = env.set_active_ix(&owner, &protection, false);
    rows.push(("set_active", env.send_cu(ix, &[&user.kp]).unwrap()));
    let ix = env.close_protection_ix(&owner, &user.usdc, &protection);
    rows.push(("close_protection (closes escrow)", env.send_cu(ix, &[&user.kp]).unwrap()));

    println!("| instruction | CU |\n|---|---:|");
    for (name, cu) in &rows {
        println!("| {name} | {cu} |");
        assert!(*cu < 200_000, "{name} exceeds the default per-instruction budget");
    }
}
