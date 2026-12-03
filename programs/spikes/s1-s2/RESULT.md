# Spike S1 + S2 — result (2026-12-03 14:00 TR)

**S1 GO · S2 GO (Plan A, Hawkeye CPI).** Throwaway code; the Guard is built separately (M1/M2).

Run (WSL Ubuntu-24.04, Solana CLI 3.1.10, platform-tools v1.52), from Windows:
`wsl -d Ubuntu-24.04 -u root -- bash -lc '. ~/.cargo/env; export PATH=$HOME/.local/share/solana/install/active_release/bin:$PATH; mkdir -p ~/ripcord-spike/src; cp /mnt/c/Users/ASUS/ripcord-a/programs/spikes/s1-s2/* ~/ripcord-spike/src/; sed -i "s/\r$//" ~/ripcord-spike/src/*; bash ~/ripcord-spike/src/run.sh'`
It applies `rescue_spike.rs` + `rescue_spike_test.rs` to Phoenix's `rise-public/programs/example-program`
(commit 84e95e5 = phoenix-rise 0.15.0) and runs the LiteSVM test with `PHOENIX_MAINNET_BPF_PROGRAMS=1`, which
loads the **real deployed mainnet** Phoenix Eternal, Ember and Hawkeye programs (read-only fetch from public RPC,
$0) on top of Phoenix's own localnet fixture (markets, oracle, book, funded actors).

Test `s1_s2_pda_position_authority_reduce_only_with_hawkeye_health`, output:

```
positions (base lots): [24], position_authority=7isf…  (trader wallet)
pre-delegation rescue rejected: InstructionError(1, IncorrectAuthority)          <- Phoenix auth check
--- DelegateTrader(new_position_authority = PDA ["ripcord_guard", trader]) ---
bid-side (increase) rescue result: InstructionError(1, Custom(24588))           <- OrderReduceOnlyIncreaseExposure
rescue-spike: pre  mm=8040000 eff_collateral=9999998715580 tier=0
rescue-spike: CPI PlaceMarketOrderDelegated (ReduceOnly) signed by guard PDA
rescue-spike: post mm=6365000 eff_collateral=9999998448167 tier=0
rescue-spike: OK
positions (base lots): [19]   position before=24 after=19
spike program consumed 181775 CU total (Hawkeye view_margin 9883 CU each, Phoenix order ~42k CU)
test result: ok. 1 passed
```

Update 15:00: second test `s1_guard_pda_with_data_owned_by_program` pre-creates the guard address as a program-owned
account with 256 bytes of data (like the SPEC `Protection` PDA) — same result (24 → 19, same rejections). Both tests
also assert the trader PDA schema `["trader", authority, [pda_index, subaccount_index]]`. `2 passed`.

## Facts the Guard must follow

1. Sign as **primary position authority** with `PlaceMarketOrderDelegated`: `trader_wallet = permission_account = guard PDA`.
2. The guard PDA must be passed **writable** in the outer instruction (Phoenix marks `permission_account` writable;
   readonly gives `PrivilegeEscalation`). It does not need to exist or hold data (here it is a data-less PDA).
3. Phoenix itself rejects reduce-only orders that would increase exposure (`24588`) — I1 has two layers.
4. Health = Hawkeye `view_margin` CPI + `get_return_data` (SDK: `ix::cpi::hawkeye::ViewMargin::invoke_and_decode`).
   Returns `risk_tier`, `risk_state`, `is_liquidatable`, `maintenance_margin`, `effective_collateral`, … .
   Compare health with the **exact ratio** (cross-multiplication), not the ×1000 integer score, which rounds to 0
   on well-collateralised accounts.
5. Budget: ~182k CU for read → order → read in this fixture; request 1.4M in the rescue tx (B saw ≥500k needed on a fork).
6. The CPI helpers in `phoenix_rise::ix::cpi` are **pinocchio**-typed. An Anchor Guard must build the Phoenix and
   Hawkeye instructions by hand (or via the `ix` + `solana` features) and call `invoke_signed`. Decide in M1.
