//! LiteSVM harness for the Guard. No SPL crates: token state is packed by hand so the test
//! deps stay on litesvm's own address types. Discriminators and error codes come from the IDL.
#![allow(dead_code)]

use std::collections::HashMap;
use std::path::PathBuf;

use litesvm::LiteSVM;
use solana_account::Account;
use solana_instruction::{AccountMeta, Instruction};
use solana_keypair::Keypair;
use solana_pubkey::Pubkey;
use solana_signer::Signer;
use solana_transaction::Transaction;

pub const PROGRAM_ID: Pubkey = Pubkey::from_str_const("B2MAoFHCwkEp2jDWYENfZzYZQ8pD15aqyr3GMNp33vx8");
pub const PHOENIX_PROGRAM_ID: Pubkey =
    Pubkey::from_str_const("EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih");
pub const TOKEN_PROGRAM_ID: Pubkey =
    Pubkey::from_str_const("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
pub const ATA_PROGRAM_ID: Pubkey =
    Pubkey::from_str_const("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
pub const SYSTEM_PROGRAM_ID: Pubkey = Pubkey::from_str_const("11111111111111111111111111111111");
pub const BPF_LOADER_UPGRADEABLE_ID: Pubkey =
    Pubkey::from_str_const("BPFLoaderUpgradeab1e11111111111111111111111");
pub const USDC_MINT: Pubkey = Pubkey::from_str_const("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");

/// Anchor framework error codes used in assertions.
pub const ANCHOR_CONSTRAINT_HAS_ONE: u32 = 2001;
pub const ANCHOR_CONSTRAINT_SEEDS: u32 = 2006;

pub fn crate_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

pub struct Idl {
    disc: HashMap<String, [u8; 8]>,
    errors: HashMap<String, u32>,
}

impl Idl {
    pub fn load() -> Self {
        let path = crate_dir().join("../target/idl/ripcord_guard.json");
        let raw = std::fs::read_to_string(&path)
            .unwrap_or_else(|e| panic!("read {}: {e} (run `anchor build` first)", path.display()));
        let v: serde_json::Value = serde_json::from_str(&raw).expect("idl json");
        let mut disc = HashMap::new();
        for section in ["instructions", "accounts", "events"] {
            for item in v[section].as_array().expect("idl section") {
                let d: Vec<u8> = item["discriminator"]
                    .as_array()
                    .expect("discriminator")
                    .iter()
                    .map(|b| b.as_u64().expect("byte") as u8)
                    .collect();
                disc.insert(item["name"].as_str().expect("name").to_string(), d.try_into().expect("8 bytes"));
            }
        }
        let mut errors = HashMap::new();
        for e in v["errors"].as_array().expect("errors") {
            errors.insert(
                e["name"].as_str().expect("name").to_string(),
                e["code"].as_u64().expect("code") as u32,
            );
        }
        Self { disc, errors }
    }

    pub fn disc(&self, name: &str) -> [u8; 8] {
        *self.disc.get(name).unwrap_or_else(|| panic!("no discriminator for {name}"))
    }

    pub fn err(&self, name: &str) -> u32 {
        *self.errors.get(name).unwrap_or_else(|| panic!("no error {name}"))
    }
}

// ---------- Policy (borsh, field order = state.rs) ----------

#[derive(Clone, Copy, Debug)]
pub struct Policy {
    pub mode: u8, // 0 Auto, 1 Ladder, 2 Paused
    pub trigger_score: u16,
    pub target_score: u16,
    pub min_improvement: u16,
    pub max_step_bps: u16,
    pub max_total_bps: u16,
    pub cooldown_slots: u32,
    pub max_slippage_bps: u16,
    pub bounty_base: u64,
    pub bounty_bps: u16,
    pub bounty_cap: u64,
}

/// `PRESETS.balanced` in packages/shared/src/policy.ts.
pub fn balanced() -> Policy {
    Policy {
        mode: 0,
        trigger_score: 800,
        target_score: 600,
        min_improvement: 50,
        max_step_bps: 2500,
        max_total_bps: 7500,
        cooldown_slots: 25,
        max_slippage_bps: 100,
        bounty_base: 50_000,
        bounty_bps: 10,
        bounty_cap: 5_000_000,
    }
}

pub const POLICY_LEN: usize = 1 + 2 * 5 + 4 + 2 + 8 + 2 + 8 + 4 * (16 + 8 + 2 + 1);

impl Policy {
    pub fn encode(&self, out: &mut Vec<u8>) {
        out.push(self.mode);
        for v in [
            self.trigger_score,
            self.target_score,
            self.min_improvement,
            self.max_step_bps,
            self.max_total_bps,
        ] {
            out.extend_from_slice(&v.to_le_bytes());
        }
        out.extend_from_slice(&self.cooldown_slots.to_le_bytes());
        out.extend_from_slice(&self.max_slippage_bps.to_le_bytes());
        out.extend_from_slice(&self.bounty_base.to_le_bytes());
        out.extend_from_slice(&self.bounty_bps.to_le_bytes());
        out.extend_from_slice(&self.bounty_cap.to_le_bytes());
        out.extend_from_slice(&[0u8; 4 * (16 + 8 + 2 + 1)]); // empty ladder
    }
}

// ---------- Decoded accounts ----------

#[derive(Debug)]
pub struct ProtectionState {
    pub owner: Pubkey,
    pub trader: Pubkey,
    pub pda_index: u8,
    pub subaccount_index: u8,
    pub policy_bytes: Vec<u8>,
    pub active: bool,
    pub last_rescue_slot: u64,
    pub window_start_slot: u64,
    pub window_reduced_bps: u16,
    pub rescues: u32,
    pub total_reduced_notional: u64,
    pub total_bounty_paid: u64,
    pub bump: u8,
}

fn rd<const N: usize>(d: &[u8], o: &mut usize) -> [u8; N] {
    let b: [u8; N] = d[*o..*o + N].try_into().expect("slice");
    *o += N;
    b
}

pub fn decode_protection(data: &[u8]) -> ProtectionState {
    let mut o = 8;
    let owner = Pubkey::new_from_array(rd::<32>(data, &mut o));
    let trader = Pubkey::new_from_array(rd::<32>(data, &mut o));
    let pda_index = rd::<1>(data, &mut o)[0];
    let subaccount_index = rd::<1>(data, &mut o)[0];
    let policy_bytes = data[o..o + POLICY_LEN].to_vec();
    o += POLICY_LEN;
    ProtectionState {
        owner,
        trader,
        pda_index,
        subaccount_index,
        policy_bytes,
        active: rd::<1>(data, &mut o)[0] != 0,
        last_rescue_slot: u64::from_le_bytes(rd(data, &mut o)),
        window_start_slot: u64::from_le_bytes(rd(data, &mut o)),
        window_reduced_bps: u16::from_le_bytes(rd(data, &mut o)),
        rescues: u32::from_le_bytes(rd(data, &mut o)),
        total_reduced_notional: u64::from_le_bytes(rd(data, &mut o)),
        total_bounty_paid: u64::from_le_bytes(rd(data, &mut o)),
        bump: rd::<1>(data, &mut o)[0],
    }
}

// ---------- SPL token state, packed by hand ----------

pub const MINT_LEN: usize = 82;
pub const TOKEN_ACCOUNT_LEN: usize = 165;

pub fn pack_mint(decimals: u8) -> Vec<u8> {
    let mut d = vec![0u8; MINT_LEN];
    // mint_authority: COption::None (tag 0), supply 0
    d[44] = decimals;
    d[45] = 1; // is_initialized
    d
}

pub fn pack_token_account(mint: &Pubkey, owner: &Pubkey, amount: u64) -> Vec<u8> {
    let mut d = vec![0u8; TOKEN_ACCOUNT_LEN];
    d[0..32].copy_from_slice(mint.as_ref());
    d[32..64].copy_from_slice(owner.as_ref());
    d[64..72].copy_from_slice(&amount.to_le_bytes());
    d[108] = 1; // AccountState::Initialized
    d
}

pub fn token_amount(svm: &LiteSVM, addr: &Pubkey) -> Option<u64> {
    let a = svm.get_account(addr)?;
    if a.data.len() < 72 || a.lamports == 0 {
        return None;
    }
    Some(u64::from_le_bytes(a.data[64..72].try_into().expect("amount")))
}

pub fn ata(owner: &Pubkey, mint: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(
        &[owner.as_ref(), TOKEN_PROGRAM_ID.as_ref(), mint.as_ref()],
        &ATA_PROGRAM_ID,
    )
    .0
}

// ---------- PDAs ----------

/// The Guard's ProgramData account (upgradeable loader).
pub fn programdata_pda() -> Pubkey {
    Pubkey::find_program_address(&[PROGRAM_ID.as_ref()], &BPF_LOADER_UPGRADEABLE_ID).0
}

/// LiteSVM deploys with no upgrade authority; rewrite `ProgramData.upgrade_authority_address`
/// (layout: u32 tag 3, u64 slot, Option<Pubkey>) to model a real deploy.
pub fn set_upgrade_authority(svm: &mut LiteSVM, authority: Option<&Pubkey>) {
    let pd = programdata_pda();
    let mut a = svm.get_account(&pd).expect("programdata");
    assert_eq!(u32::from_le_bytes(a.data[0..4].try_into().unwrap()), 3, "not ProgramData");
    match authority {
        Some(k) => {
            a.data[12] = 1;
            a.data[13..45].copy_from_slice(k.as_ref());
        }
        None => {
            a.data[12] = 0;
            a.data[13..45].fill(0);
        }
    }
    svm.set_account(pd, a).expect("programdata write");
}

pub fn config_pda() -> Pubkey {
    Pubkey::find_program_address(&[b"config"], &PROGRAM_ID).0
}

pub fn protection_pda(owner: &Pubkey, trader: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[b"protection", owner.as_ref(), trader.as_ref()], &PROGRAM_ID).0
}

pub fn trader_pda(owner: &Pubkey, pda_index: u8, subaccount_index: u8) -> Pubkey {
    Pubkey::find_program_address(
        &[b"trader", owner.as_ref(), &[pda_index, subaccount_index]],
        &PHOENIX_PROGRAM_ID,
    )
    .0
}

// ---------- Harness ----------

pub struct Env {
    pub svm: LiteSVM,
    pub idl: Idl,
    pub admin: Keypair,
}

pub struct User {
    pub kp: Keypair,
    pub usdc: Pubkey,
}

impl Env {
    /// Fresh SVM with the Guard loaded, USDC mint present, and the Config initialised.
    pub fn new() -> Self {
        let mut svm = LiteSVM::new();
        let so = crate_dir().join("../target/deploy/ripcord_guard.so");
        svm.add_program_from_file(PROGRAM_ID, &so)
            .unwrap_or_else(|e| panic!("load {}: {e:?} (run `anchor build` first)", so.display()));
        svm.set_account(
            USDC_MINT,
            Account {
                lamports: 1_000_000_000,
                data: pack_mint(6),
                owner: TOKEN_PROGRAM_ID,
                executable: false,
                rent_epoch: 0,
            },
        )
        .expect("mint");
        let admin = Keypair::new();
        svm.airdrop(&admin.pubkey(), 10_000_000_000).expect("airdrop");
        set_upgrade_authority(&mut svm, Some(&admin.pubkey()));
        let mut env = Self { svm, idl: Idl::load(), admin };
        env.initialize_config(10, 0).expect("initialize_config");
        env
    }

    /// Wraps an SVM that already holds the Guard and its Config (e.g. a fork snapshot).
    pub fn from_svm(svm: LiteSVM) -> Self {
        Self { svm, idl: Idl::load(), admin: Keypair::new() }
    }

    pub fn user(&mut self, usdc_amount: u64) -> User {
        let kp = Keypair::new();
        self.svm.airdrop(&kp.pubkey(), 10_000_000_000).expect("airdrop");
        let usdc = ata(&kp.pubkey(), &USDC_MINT);
        self.set_token_account(usdc, &kp.pubkey(), usdc_amount);
        User { kp, usdc }
    }

    pub fn set_token_account(&mut self, addr: Pubkey, owner: &Pubkey, amount: u64) {
        self.svm
            .set_account(
                addr,
                Account {
                    lamports: 2_039_280,
                    data: pack_token_account(&USDC_MINT, owner, amount),
                    owner: TOKEN_PROGRAM_ID,
                    executable: false,
                    rent_epoch: 0,
                },
            )
            .expect("token account");
    }

    /// Sends one instruction. Expires the blockhash first so identical retries are real retries.
    pub fn send(&mut self, ix: Instruction, signers: &[&Keypair]) -> Result<(), String> {
        self.send_cu(ix, signers).map(|_| ())
    }

    /// As `send`, returning the compute units the transaction consumed.
    pub fn send_cu(&mut self, ix: Instruction, signers: &[&Keypair]) -> Result<u64, String> {
        self.svm.expire_blockhash();
        let payer = signers[0].pubkey();
        let tx = Transaction::new_signed_with_payer(&[ix], Some(&payer), signers, self.svm.latest_blockhash());
        self.svm
            .send_transaction(tx)
            .map(|m| m.compute_units_consumed)
            .map_err(|f| format!("{:?} | logs: {:?}", f.err, f.meta.logs))
    }

    fn ix(&self, name: &str, args: &[u8], accounts: Vec<AccountMeta>) -> Instruction {
        let mut data = self.idl.disc(name).to_vec();
        data.extend_from_slice(args);
        Instruction { program_id: PROGRAM_ID, accounts, data }
    }

    pub fn initialize_config(&mut self, min_cooldown_slots: u32, fee_bps: u16) -> Result<(), String> {
        let admin = self.admin.insecure_clone();
        let ix = self.initialize_config_ix(&admin.pubkey(), min_cooldown_slots, fee_bps);
        self.send(ix, &[&admin])
    }

    pub fn initialize_config_ix(&self, admin: &Pubkey, min_cooldown_slots: u32, fee_bps: u16) -> Instruction {
        let mut args = min_cooldown_slots.to_le_bytes().to_vec();
        args.extend_from_slice(&fee_bps.to_le_bytes());
        self.ix(
            "initialize_config",
            &args,
            vec![
                AccountMeta::new(*admin, true),
                AccountMeta::new_readonly(programdata_pda(), false),
                AccountMeta::new(config_pda(), false),
                AccountMeta::new_readonly(USDC_MINT, false),
                AccountMeta::new_readonly(SYSTEM_PROGRAM_ID, false),
            ],
        )
    }

    pub fn create_protection_ix(
        &self,
        owner: &Pubkey,
        trader: &Pubkey,
        policy: &Policy,
        pda_index: u8,
        sub: u8,
    ) -> Instruction {
        let mut args = Vec::new();
        policy.encode(&mut args);
        args.extend_from_slice(&[pda_index, sub]);
        let protection = protection_pda(owner, trader);
        self.ix(
            "create_protection",
            &args,
            vec![
                AccountMeta::new(*owner, true),
                AccountMeta::new_readonly(config_pda(), false),
                AccountMeta::new_readonly(*trader, false),
                AccountMeta::new(protection, false),
                AccountMeta::new_readonly(USDC_MINT, false),
                AccountMeta::new(ata(&protection, &USDC_MINT), false),
                AccountMeta::new_readonly(TOKEN_PROGRAM_ID, false),
                AccountMeta::new_readonly(ATA_PROGRAM_ID, false),
                AccountMeta::new_readonly(SYSTEM_PROGRAM_ID, false),
            ],
        )
    }

    /// Creates a protection for `user`'s trader (0, 0) with `policy`. Returns (trader, protection).
    pub fn create_protection(&mut self, user: &User, policy: &Policy) -> Result<(Pubkey, Pubkey), String> {
        let owner = user.kp.pubkey();
        let trader = trader_pda(&owner, 0, 0);
        let ix = self.create_protection_ix(&owner, &trader, policy, 0, 0);
        self.send(ix, &[&user.kp])?;
        Ok((trader, protection_pda(&owner, &trader)))
    }

    /// fund/withdraw share an account list. `signer` may differ from the protection owner.
    pub fn escrow_ix(&self, name: &str, signer: &Pubkey, signer_usdc: &Pubkey, protection: &Pubkey, amount: u64) -> Instruction {
        self.ix(
            name,
            &amount.to_le_bytes(),
            vec![
                AccountMeta::new_readonly(*signer, true),
                AccountMeta::new_readonly(*protection, false),
                AccountMeta::new_readonly(USDC_MINT, false),
                AccountMeta::new(*signer_usdc, false),
                AccountMeta::new(ata(protection, &USDC_MINT), false),
                AccountMeta::new_readonly(TOKEN_PROGRAM_ID, false),
            ],
        )
    }

    pub fn set_paused_ix(&self, signer: &Pubkey, paused: bool) -> Instruction {
        self.ix(
            "set_paused",
            &[paused as u8],
            vec![AccountMeta::new_readonly(*signer, true), AccountMeta::new(config_pda(), false)],
        )
    }

    pub fn set_protocol_fee_ix(&self, signer: &Pubkey, fee_bps: u16) -> Instruction {
        self.ix(
            "set_protocol_fee",
            &fee_bps.to_le_bytes(),
            vec![AccountMeta::new_readonly(*signer, true), AccountMeta::new(config_pda(), false)],
        )
    }

    pub fn update_policy_ix(&self, signer: &Pubkey, protection: &Pubkey, policy: &Policy) -> Instruction {
        let mut args = Vec::new();
        policy.encode(&mut args);
        self.ix(
            "update_policy",
            &args,
            vec![AccountMeta::new_readonly(*signer, true), AccountMeta::new(*protection, false)],
        )
    }

    pub fn set_active_ix(&self, signer: &Pubkey, protection: &Pubkey, active: bool) -> Instruction {
        self.ix(
            "set_active",
            &[active as u8],
            vec![AccountMeta::new_readonly(*signer, true), AccountMeta::new(*protection, false)],
        )
    }

    pub fn close_protection_ix(&self, signer: &Pubkey, signer_usdc: &Pubkey, protection: &Pubkey) -> Instruction {
        self.ix(
            "close_protection",
            &[],
            vec![
                AccountMeta::new(*signer, true),
                AccountMeta::new(*protection, false),
                AccountMeta::new_readonly(USDC_MINT, false),
                AccountMeta::new(*signer_usdc, false),
                AccountMeta::new(ata(protection, &USDC_MINT), false),
                AccountMeta::new_readonly(TOKEN_PROGRAM_ID, false),
            ],
        )
    }

    pub fn protection(&self, addr: &Pubkey) -> Option<ProtectionState> {
        let a = self.svm.get_account(addr)?;
        if a.lamports == 0 || a.data.is_empty() {
            return None;
        }
        Some(decode_protection(&a.data))
    }

    /// Flip `Config.paused` through the admin's `set_paused` instruction (D-110).
    pub fn set_config_paused(&mut self, paused: bool) {
        let admin = self.admin.insecure_clone();
        let ix = self.set_paused_ix(&admin.pubkey(), paused);
        self.send(ix, &[&admin]).expect("set_paused");
    }
}

// ---------- rescue ----------

pub const HAWKEYE_PROGRAM_ID: Pubkey = Pubkey::from_str_const("RiSeVw3ZjNfsaXPRb4mgaqYaEEt41pNNJoDvVh7pgQj");
pub const PHOENIX_LOG_AUTHORITY: Pubkey = Pubkey::from_str_const("GdxfTLSsdSY37G6fZoYtdGDSfgFnbT2EmRpuePZxWShS");
pub const PHOENIX_GLOBAL_CONFIG: Pubkey = Pubkey::from_str_const("2zskx2iyCvb6Stg7RBZkt1f6MrF4dpYtMG3yMvKwqtUZ");

/// `RescueParams` (Borsh). kind: 0 CancelRiskIncreasing, 1 ReduceOnly.
#[derive(Clone, Debug)]
pub struct RescueArgs {
    pub kind: u8,
    pub symbol: [u8; 16],
    pub size_lots: u64,
    pub limit_price: u64,
    pub gti: u8,
    pub atb: u8,
}

pub fn symbol(s: &str) -> [u8; 16] {
    let mut b = [0u8; 16];
    b[..s.len()].copy_from_slice(s.as_bytes());
    b
}

/// The Phoenix accounts a `rescue` names, in the `Rescue` struct order.
#[derive(Clone, Debug)]
pub struct PhoenixMarket {
    pub perp_asset_map: Pubkey,
    pub orderbook: Pubkey,
    pub spline_collection: Pubkey,
    pub global_trader_index: Vec<Pubkey>,
    pub active_trader_buffer: Vec<Pubkey>,
}

impl Env {
    /// `rescue` with the account order of `instructions/rescue.rs` (the rescuer contract).
    pub fn rescue_ix(
        &self,
        rescuer: &Pubkey,
        rescuer_usdc: &Pubkey,
        protection: &Pubkey,
        trader: &Pubkey,
        m: &PhoenixMarket,
        a: &RescueArgs,
    ) -> Instruction {
        let mut args = vec![a.kind];
        args.extend_from_slice(&a.symbol);
        args.extend_from_slice(&a.size_lots.to_le_bytes());
        args.extend_from_slice(&a.limit_price.to_le_bytes());
        args.extend_from_slice(&[a.gti, a.atb]);
        let mut accounts = vec![
            AccountMeta::new(*rescuer, true),
            AccountMeta::new_readonly(config_pda(), false),
            AccountMeta::new(*protection, false),
            AccountMeta::new(*trader, false),
            AccountMeta::new(ata(protection, &USDC_MINT), false),
            AccountMeta::new(*rescuer_usdc, false),
            AccountMeta::new_readonly(USDC_MINT, false),
            AccountMeta::new_readonly(PHOENIX_PROGRAM_ID, false),
            AccountMeta::new_readonly(HAWKEYE_PROGRAM_ID, false),
            AccountMeta::new_readonly(PHOENIX_LOG_AUTHORITY, false),
            AccountMeta::new(PHOENIX_GLOBAL_CONFIG, false),
            AccountMeta::new(m.perp_asset_map, false),
            AccountMeta::new(m.orderbook, false),
            AccountMeta::new(m.spline_collection, false),
            AccountMeta::new_readonly(TOKEN_PROGRAM_ID, false),
        ];
        for k in m.global_trader_index.iter().chain(m.active_trader_buffer.iter()) {
            accounts.push(AccountMeta::new(*k, false));
        }
        self.ix("rescue", &args, accounts)
    }

    /// Phoenix-owned placeholder accounts: enough for the `Rescue` owner constraints, never
    /// enough for the orderbook header (so a rescue that gets past the cooldown stops at
    /// `MarketMismatch`, before any CPI).
    pub fn dummy_market(&mut self) -> PhoenixMarket {
        let mut mk = || {
            let k = Pubkey::new_unique();
            self.svm
                .set_account(
                    k,
                    Account { lamports: 1_000_000, data: vec![0u8; 64], owner: PHOENIX_PROGRAM_ID, executable: false, rent_epoch: 0 },
                )
                .expect("dummy");
            k
        };
        PhoenixMarket {
            perp_asset_map: mk(),
            orderbook: mk(),
            spline_collection: mk(),
            global_trader_index: vec![mk()],
            active_trader_buffer: vec![mk()],
        }
    }

    /// Writes the rescue bookkeeping of a Protection directly (state a past rescue would leave).
    pub fn set_rescue_state(&mut self, protection: &Pubkey, last_rescue_slot: u64, window_start_slot: u64, window_reduced_bps: u16, rescues: u32) {
        let mut a = self.svm.get_account(protection).expect("protection");
        let o = 8 + 32 + 32 + 2 + POLICY_LEN + 1;
        a.data[o..o + 8].copy_from_slice(&last_rescue_slot.to_le_bytes());
        a.data[o + 8..o + 16].copy_from_slice(&window_start_slot.to_le_bytes());
        a.data[o + 16..o + 18].copy_from_slice(&window_reduced_bps.to_le_bytes());
        a.data[o + 18..o + 22].copy_from_slice(&rescues.to_le_bytes());
        self.svm.set_account(*protection, a).expect("protection write");
    }

    pub fn warp(&mut self, slot: u64) {
        self.svm.warp_to_slot(slot);
    }
}

/// Asserts the error is exactly `Custom(code)`. Never accept a bare `is_err()`.
#[track_caller]
pub fn assert_custom(res: Result<(), String>, code: u32) {
    let e = res.expect_err(&format!("expected Custom({code}), got Ok"));
    assert!(e.contains(&format!("Custom({code})")), "expected Custom({code}), got: {e}");
}

#[track_caller]
pub fn assert_custom_any(res: Result<(), String>, codes: &[u32]) {
    let e = res.expect_err(&format!("expected one of {codes:?}, got Ok"));
    assert!(
        codes.iter().any(|c| e.contains(&format!("Custom({c})"))),
        "expected one of {codes:?}, got: {e}"
    );
}
