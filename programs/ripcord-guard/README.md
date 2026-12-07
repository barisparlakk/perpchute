# ripcord-guard (the PerpChute Guard)

Anchor program that de-risks a Phoenix perps account before it gets liquidated. The trader makes the Guard's **Protection PDA** their Phoenix position authority. Anyone may then call `rescue`, which:

1. proves the account is at risk (Hawkeye margin);
2. places a reduce-only IOC order inside a price band;
3. proves the account is safer afterwards;
4. pays the caller a capped USDC bounty from the owner's escrow, less an optional protocol fee to the treasury (D-112).

Spec: SPEC §5. Threat model and invariant tests: [SECURITY.md](SECURITY.md). Decisions: D-101…D-112.

- **Program ID (local fork only):** `B2MAoFHCwkEp2jDWYENfZzYZQ8pD15aqyr3GMNp33vx8`
- **IDL:** `packages/shared/idl/ripcord_guard.json`

## Architecture

```mermaid
flowchart LR
    owner["Trader wallet<br/>(owner)"]
    rescuer["Rescuer bot<br/>(anyone)"]

    subgraph guard["PerpChute Guard program"]
        protection["Protection PDA<br/>policy · cooldown · counters<br/>= Phoenix position authority"]
        rescue["rescue()<br/>1 at risk? 2 act 3 safer? 4 pay"]
        escrow[("Escrow<br/>USDC ATA of the PDA")]
    end

    subgraph phoenix["Phoenix perps"]
        trader["Trader account<br/>positions · orders · collateral"]
        hawkeye["Hawkeye<br/>margin views"]
    end

    treasury[("Treasury<br/>admin's USDC ATA")]

    owner -- "create_protection · fund_escrow" --> protection
    owner -- "DelegateTrader → PDA<br/>(revoke: DelegateTrader → owner)" --> trader
    owner -- "fund / withdraw" --> escrow
    rescuer -- "rescue tx (permissionless)" --> rescue
    rescue -- "CPI: view margin before / after" --> hawkeye
    hawkeye -. reads .-> trader
    rescue -- "CPI signed by the PDA:<br/>reduce-only IOC or CancelUpTo" --> trader
    rescue --> protection
    escrow -- "bounty − fee" --> rescuer
    escrow -- "protocol fee (D-112)" --> treasury
```

The Guard never holds the trader's collateral. Funds move only from the owner's escrow: the bounty, and the protocol fee out of it. The owner can leave at any time: `set_active(false)`, `close_protection`, or a Phoenix `DelegateTrader` back to the wallet, after which every rescue fails (I6).

## Instructions

| Instruction | Signer | Does |
|---|---|---|
| `initialize_config(min_cooldown_slots, protocol_fee_bps)` | the program's **upgrade authority** | Singleton `["config"]`: admin (= that signer), pause flag, cooldown floor, USDC mint. Accounts: `admin, program_data (the Guard's ProgramData), config, usdc_mint, system_program` (D-110) |
| `set_paused(bool)` | admin | Global kill switch: stops `rescue` only; owner instructions keep working (D-110) |
| `set_protocol_fee(bps)` | admin | Share of each bounty paid to the treasury, the admin's USDC ATA. At most `MAX_PROTOCOL_FEE_BPS` = 2000 (20%), also checked in `initialize_config`. Emits `ProtocolFeeChanged` (D-112) |
| `create_protection(policy, pda_index, subaccount_index)` | owner | Derives the Phoenix trader PDA from the owner and indices, validates the policy against `POLICY_BOUNDS`, creates `["protection", owner, trader]` and its USDC escrow ATA (`init_if_needed`) |
| `fund_escrow(amount)` / `withdraw_escrow(amount)` | owner | Moves USDC between the owner and the escrow |
| `update_policy(policy)` | owner | Replaces the policy (validated) |
| `set_active(bool)` | owner | Turns rescues on or off; always allowed |
| `close_protection` | owner | Returns the whole escrow and all rent to the owner; always allowed |
| `rescue(params)` | anyone | `ReduceOnly`: a capped reduce-only IOC. `CancelRiskIncreasing`: cancel the trader's resting orders on the position's own side (D-111). See below |

### `rescue` accounts (the contract for rescuers)

In this order. All accounts are writable unless marked read-only.

1. `rescuer` (signer)
2. `config` (read-only)
3. `protection`
4. `trader` (= `protection.trader`)
5. `escrow` (Protection's USDC ATA)
6. `rescuer_usdc` (a USDC token account owned by the rescuer)
7. `usdc_mint` (read-only)
8. `phoenix_program` (read-only)
9. `hawkeye_program` (read-only)
10. `phoenix_log_authority` (read-only)
11. `phoenix_global_config`
12. `perp_asset_map`
13. `orderbook`
14. `spline_collection`
15. `token_program` (read-only)

Then come the remaining accounts: Phoenix `global_trader_index` accounts, followed by `active_trader_buffer` accounts. Their counts go in `RescueParams`: `{ kind: ReduceOnly, symbol: [u8;16], size_lots, limit_price (ticks, worst price), global_trader_index_count, active_trader_buffer_count }`.

**Protocol fee (D-112).** If `config.protocol_fee_bps > 0`, append one more account after the Phoenix ones: the treasury, which is the associated token account of `config.admin` for `config.usdc_mint` (writable). When the fee is 0, append nothing; an extra account gives `InvalidRemainingAccounts`. A missing or wrong treasury gives `InvalidTreasury`. The fee comes out of the bounty, so the owner pays the same: the escrow pays `bounty`, the treasury gets `floor(bounty × bps / 10000)` and the rescuer the rest. `RescueExecuted.bounty` is the escrow debit; the new last field `protocol_fee` is the treasury's share.

For `CancelRiskIncreasing` (`kind` 0), pass `size_lots = 0` and `limit_price = 0` (anything else gives `InvalidAmount`). The accounts are the same. It fails with `NothingToCancel` if no maintenance margin was released.

Compute-unit limit: **send every rescue, of either kind, with 1.4M** (or simulate first). Without resting orders a `ReduceOnly` uses about 277k. Each resting order on the trader makes the four Hawkeye views dearer (about 13k → about 80k each): a `ReduceOnly` with one resting order used 572k and a cancel 497k on the snapshot (D-111).

## Onboarding and exit transactions (web app)

Each flow is one transaction, signed by the trader's wallet. This is the order `web/app/api/protect/build/route.ts` builds.

**Protect:**
1. Guard `create_protection(policy, pda_index, subaccount_index)`: creates the Protection PDA and escrow ATA.
2. Phoenix `DelegateTrader(newPositionAuthority = Protection PDA)`. TS: `buildDelegateTraderIx({ traderWallet: owner, traderAccount: trader, newPositionAuthority: protection })`.
3. Guard `fund_escrow(amount)`: the bounty budget in USDC atoms. Left out when the amount is 0.

No instruction reads another's result: `create_protection` doesn't check the delegation, and Phoenix doesn't need the PDA to exist. So `DelegateTrader → create_protection → fund_escrow` should be equivalent, but **only create-before-delegate has run**: B's `scripts/protect.mts` sends `create_protection` + `DelegateTrader` in one tx, then `fund_escrow`. Bundling them means the trader is never delegated without a Protection, or the reverse.

**Exit:**
1. Phoenix `DelegateTrader(newPositionAuthority = owner)`.
2. Associated Token `CreateIdempotent` for the owner's USDC account, so the escrow has somewhere to go (a no-op if it exists).
3. Guard `close_protection`.

To pause without exiting, use `set_active(false)`, which keeps the delegation.

## Build and test

Toolchain: Anchor 1.x and Solana 3.x, built in WSL (Ubuntu-24.04). Run from `programs/`:

```bash
anchor build
cargo test -p ripcord-guard -- --test-threads=1
```

| Test file | What |
|---|---|
| `src/rules.rs` (unit) | score/trigger, exact improvement, step/window, slippage band, bounty, protocol fee share |
| `tests/m1_owner.rs` | every owner instruction, every `POLICY_BOUNDS` edge on-chain, bounds = `policy.ts`, strangers rejected |
| `tests/invariants.rs` | I1 (cancel kind carries no size/price), I2 (wrong trader), I5 (foreign bounty account, non-ATA escrow), I6 (owner exit in 8 states), I8 (cooldown, config floor, no zero cooldown, checked slot math); no Phoenix needed |
| `tests/orderbook_header.rs` | header parse against real mainnet SOL orderbook bytes |
| `tests/fork_snapshot.rs` | **full `rescue` with the real Phoenix and Hawkeye binaries**: a landed rescue (I1/I5), I3, I4, I7, same-slot and same-tx duplicates (I8), and `CancelRiskIncreasing` (healthy, nothing to cancel, only the same side cancelled); the protocol fee split on both kinds and refusals that leave the ledger untouched (D-112); I6 in Phoenix: the owner revokes with `DelegateTrader` and every rescue fails, then re-delegating makes it land again. **Needs a local snapshot; prints SKIP and passes without one** |
| `tests/admin.rs` | `initialize_config` only by the upgrade authority (not a front-runner, not via another program's ProgramData, never on an immutable program); `set_paused` admin-only and gating `rescue`; `set_protocol_fee` admin-only and capped (also at init); the treasury must be the admin's USDC ATA (missing, the rescuer's own, read-only, wrong mint, uncreated) |
| `tests/cu_report.rs` | compute units per owner instruction (`-- --nocapture` prints the table) |

`fork_snapshot.rs` needs a snapshot. Without one, it prints `SKIP` and passes. To take one, read-only, from a running local fork (it sends no transactions and copies no keys):

```bash
RPC_URL_FORK=http://127.0.0.1:8899 python3 ripcord-guard/scripts/snapshot_fork.py <PROTECTION_PDA> <CONFIG_PDA>
```

This writes `tests/fixtures/fork/` (gitignored, about 8 MB):
- the Phoenix and Hawkeye ELFs;
- the Protection, trader, escrow and SOL market accounts;
- the Clock and LastRestartSlot sysvars. Phoenix is "active" only while LastRestartSlot equals the global config's acknowledged restart slot (D-109).

## Local fork deploy

Use the local fork (Surfpool on `:8899`) only. Never devnet or mainnet. Rescuer-side scripts live in `rescuer/` (Agent B):

```bash
pnpm --filter @ripcord/rescuer fork:up       # start the fork
pnpm --filter @ripcord/rescuer fork:guard    # deploy target/deploy/ripcord_guard.so + initialize_config (signed by the upgrade authority)
pnpm --filter @ripcord/rescuer fork:seed     # open a position on a fork trader
pnpm --filter @ripcord/rescuer fork:protect  # create_protection + DelegateTrader + fund_escrow
pnpm --filter @ripcord/rescuer fork:crash    # push the account into risk
pnpm --filter @ripcord/rescuer fork:rescue   # one rescue with before/after evidence
```

## Compute units

Owner instructions are measured on LiteSVM by `tests/cu_report.rs`. `rescue` is measured on the fork (D-108) and on the fork snapshot.

| Instruction | CU |
|---|---:|
| `initialize_config` | 10,895 |
| `set_paused` | 4,275 |
| `create_protection` (creates the escrow ATA) | 38,260 |
| `fund_escrow` | 10,449 |
| `withdraw_escrow` | 10,480 |
| `update_policy` | 6,477 |
| `set_active` | 5,939 |
| `close_protection` (closes the escrow) | 12,970 |
| `rescue` (fork, D-108 #2) | 274,261 tx / 274,111 Guard |
| `rescue` (LiteSVM fork snapshot, 300 lots SOL) | 277,002 tx |
| `rescue` (same, 10% protocol fee: second transfer + treasury check) | 281,148 tx |
| `rescue` (snapshot, 300 lots, 1 order resting) | 572,617 tx |
| `rescue` `CancelRiskIncreasing` (snapshot, 2 bids + 1 ask resting) | 496,894 tx (`CancelUpTo` about 79k; four Hawkeye views 78–86k each) |

Breakdown of a `rescue` (fork, D-108 #2):

| Part | CU |
|---|---:|
| Hawkeye `view_margin`, before and after | 13,424 + 13,430 |
| Hawkeye `view_margin_for_asset`, before and after | 7,730 + 7,733 |
| Phoenix `PlaceMarketOrderDelegated` (with its log self-CPIs) | 141,157 |
| SPL Token bounty transfer | 76 |
| Guard's own logic, account deserialisation and CPI account marshalling | about 90,500 |

That last line is mostly passing the multi-MB Phoenix accounts through three CPIs. Total: about 20% of the 1.4M transaction cap.
