//! Spike S1 + S2 LiteSVM test (throwaway). Copied into
//! `rise-public/programs/example-program/tests/` by `run.sh`.
pub mod common;

use borsh::to_vec;
use common::{
    BTC_BASE_LOTS, place_market_ix, prime_market, quote_lots_for_price, send_and_print_logs,
    setup_context, with_compute_budget,
};
use phoenix_rise::accounts::owned::Trader;
use phoenix_rise::ix::HAWKEYE_PROGRAM_ID;
use phoenix_rise::ix::constants::{
    PHOENIX_GLOBAL_CONFIGURATION, PHOENIX_LOG_AUTHORITY, PHOENIX_PROGRAM_ID, compute_discriminant,
};
use phoenix_rise::ix::delegate_trader::{DelegateTraderParams, create_delegate_trader_ix};
use phoenix_rise::ix::types::{OrderFlags, Side};
use phoenix_rise_litesvm_test::{FixtureMarket, SdkLocalnetContext, parse_pubkey, parse_pubkeys};
use rise_example_program::RescueSpikeParams;
use solana_instruction::{AccountMeta, Instruction};
use solana_pubkey::Pubkey;
use solana_instruction::error::InstructionError;
use solana_transaction_error::TransactionError;

fn guard_pda(program_id: Pubkey, trader_account: Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[b"ripcord_guard", trader_account.as_ref()], &program_id).0
}

fn position_lots(context: &SdkLocalnetContext, trader_account: &Pubkey) -> i64 {
    let trader = Trader::try_from_account_bytes(&context.account_data(trader_account))
        .expect("decode trader");
    let lots: Vec<i64> = trader
        .positions
        .entries
        .iter()
        .map(|(_, p)| p.base_lot_position.as_inner())
        .collect();
    eprintln!("positions (base lots): {lots:?}, position_authority={}", trader.position_authority);
    lots.into_iter().sum()
}

fn rescue_ix(
    context: &SdkLocalnetContext,
    program_id: Pubkey,
    trader_account: Pubkey,
    market: &FixtureMarket,
    side: Side,
    num_base_lots: u64,
) -> Instruction {
    let gti = parse_pubkeys(&context.fixture.addresses.global_trader_index);
    let atb = parse_pubkeys(&context.fixture.addresses.active_trader_buffer);
    let params = RescueSpikeParams {
        side,
        num_base_lots,
        num_quote_lots: None,
        global_trader_index_count: gti.len() as u8,
        active_trader_buffer_count: atb.len() as u8,
    };
    let mut accounts = vec![
        AccountMeta::new_readonly(*PHOENIX_PROGRAM_ID, false),
        AccountMeta::new_readonly(HAWKEYE_PROGRAM_ID, false),
        AccountMeta::new_readonly(*PHOENIX_LOG_AUTHORITY, false),
        AccountMeta::new(*PHOENIX_GLOBAL_CONFIGURATION, false),
        // The guard PDA is NOT a transaction signer: it signs only inside the CPI. Writable because
        // Phoenix marks permission_account (= the guard when signing as position authority) writable.
        AccountMeta::new(guard_pda(program_id, trader_account), false),
        AccountMeta::new(trader_account, false),
        AccountMeta::new(parse_pubkey(&context.fixture.addresses.perp_asset_map).unwrap(), false),
        AccountMeta::new(parse_pubkey(&market.orderbook).unwrap(), false),
        AccountMeta::new(parse_pubkey(&market.spline).unwrap(), false),
    ];
    accounts.extend(gti.into_iter().chain(atb).map(|k| AccountMeta::new(k, false)));
    let mut data = compute_discriminant("global:rescue_spike").to_vec();
    data.extend(to_vec(&params).unwrap());
    Instruction { program_id, accounts, data }
}

#[test]
fn s1_s2_pda_position_authority_reduce_only_with_hawkeye_health() {
    run(false);
}

/// Same flow, but the guard address is a program-owned account holding data (like the SPEC Protection PDA).
#[test]
fn s1_guard_pda_with_data_owned_by_program() {
    run(true);
}

fn run(guard_has_data: bool) {
    let Some((mut context, program_id)) = setup_context() else {
        panic!("protocol SBF artifacts missing (set PHOENIX_MAINNET_BPF_PROGRAMS=1)");
    };
    prime_market(&mut context);

    let actor = context.actor("taker0");
    let market = context.market("BTC");
    let trader_account = parse_pubkey(&actor.trader_account).unwrap();
    // Trader PDA schema check: ["trader", authority, [pda_index, subaccount_index]].
    let derived = Pubkey::find_program_address(
        &[b"trader", context.actor_pubkey("taker0").as_ref(), &[0u8, 0u8]],
        &*PHOENIX_PROGRAM_ID,
    )
    .0;
    assert_eq!(derived, trader_account, "trader PDA schema mismatch");
    if guard_has_data {
        let guard = guard_pda(program_id, trader_account);
        context
            .svm
            .set_account(
                guard,
                solana_account::Account {
                    lamports: 10_000_000,
                    data: vec![7u8; 256],
                    owner: program_id,
                    executable: false,
                    rent_epoch: 0,
                },
            )
            .unwrap();
        eprintln!("guard {guard} pre-created: owner=program, 256 bytes data");
    }
    let quote_decimals = context.fixture_mint("fakeUsdc").decimals;

    // 1. Trader opens a long, signing themselves.
    let open = with_compute_budget(place_market_ix(
        &context,
        &actor,
        &market,
        program_id,
        Side::Bid,
        BTC_BASE_LOTS,
        quote_lots_for_price(&market, 100_500.0, quote_decimals, BTC_BASE_LOTS),
        1,
        OrderFlags::None,
    ));
    send_and_print_logs(&mut context, open, &actor.seed, "open-long");
    let before = position_lots(&context, &trader_account);
    assert!(before > 0, "expected a long position, got {before}");

    // 2. Before delegation, the guard PDA has no authority over the trader.
    let early = rescue_ix(&context, program_id, trader_account, &market, Side::Ask, 5);
    let early = context.try_send_instructions_with_metadata(with_compute_budget(early), "payer");
    let early = early.err().map(|f| f.err);
    eprintln!("pre-delegation rescue rejected: {early:?}");
    assert!(
        matches!(&early, Some(TransactionError::InstructionError(1, e)) if *e != InstructionError::PrivilegeEscalation),
        "pre-delegation rescue must be rejected by Phoenix itself, got {early:?}"
    );

    // 3. Owner delegates position authority to the guard PDA (what the web app bundles).
    let guard = guard_pda(program_id, trader_account);
    let delegate = create_delegate_trader_ix(
        DelegateTraderParams::builder()
            .trader_wallet(context.actor_pubkey("taker0"))
            .trader_account(trader_account)
            .new_position_authority(guard)
            .build()
            .unwrap(),
    )
    .unwrap();
    context.send_instructions(vec![delegate.into()], &actor.seed, "delegate-trader");

    // 4. Exposure-increasing direction (Bid on a long) must not grow the position.
    let grow = rescue_ix(&context, program_id, trader_account, &market, Side::Bid, 5);
    let grow = context.try_send_instructions_with_metadata(with_compute_budget(grow), "payer");
    let grow = grow.err().map(|f| f.err);
    eprintln!("bid-side (increase) rescue result: {grow:?}");
    assert!(
        matches!(&grow, Some(TransactionError::InstructionError(1, e)) if *e != InstructionError::PrivilegeEscalation),
        "bid-side reduce-only rescue must fail with a program error, got {grow:?}"
    );
    assert_eq!(position_lots(&context, &trader_account), before);

    // 5. Anyone (payer = rescuer) calls rescue: reduce-only ask, signed by the PDA via invoke_signed.
    let rescue = rescue_ix(&context, program_id, trader_account, &market, Side::Ask, BTC_BASE_LOTS / 5);
    let logs = send_and_print_logs(&mut context, with_compute_budget(rescue), "payer", "rescue");
    let after = position_lots(&context, &trader_account);
    eprintln!("position before={before} after={after}");
    assert!(after < before && after >= 0, "position should shrink: {before} -> {after}");
    assert!(logs.iter().any(|l| l.contains("rescue-spike: OK")));
    let cu = logs
        .iter()
        .find(|l| l.contains(&program_id.to_string()) && l.contains("consumed"))
        .cloned();
    eprintln!("compute: {cu:?}");
}
