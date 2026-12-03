# Ripcord Guard — security notes

Program `ripcord_guard`, ID `B2MAoFHCwkEp2jDWYENfZzYZQ8pD15aqyr3GMNp33vx8` (local fork only; never deployed to devnet or mainnet).
Spec: SPEC §5. Decisions: D-101…D-111 in `docs/DECISIONS.md`.

## What the Guard can and cannot do

A trader sets their Phoenix `position_authority` to a **Protection PDA** `["protection", owner, trader]`, owned by the Guard. Anyone can then call `rescue`. The Guard checks on-chain that the account is at risk, places a reduce-only IOC order on Phoenix signed by that PDA, checks that the account is safer, and pays the caller a bounty from the owner's USDC escrow.

Phoenix enforces what a position authority may do (SPEC §4, D-101):

| A Protection PDA **can** | A Protection PDA **cannot** |
|---|---|
| place and cancel orders on the trader account | `WithdrawFunds`, `DepositFunds` |
| | `DelegateTrader` (re-delegate or keep authority) |

So the worst case for a Guard bug is an unnecessary partial close of a position, or cancelled orders. A Guard bug cannot move the trader's collateral. The Guard code adds a second layer on top of Phoenix's rules. Every order is `ReduceOnly` and must shrink the position without flipping it (I1). A `CancelRiskIncreasing` rescue places nothing: it cancels only resting orders on the position's own side, and the position must be unchanged afterwards (D-111).

**Custody.** The only funds the Guard program holds are the bounty escrow. That is a USDC ATA owned by the Protection PDA. The owner funds it, and the owner can withdraw from it or close it at any time.

## Threat model

| Actor | Wants | Stopped by |
|---|---|---|
| **Rescuer** (permissionless caller) | Bounties without helping; dumping the position at a bad price; repeated small rescues | I3 at-risk check against Hawkeye's live margin. I4 step, window and cooldown caps. I7 limit-price band around Hawkeye's mark. Health must strictly improve by `min_improvement` (otherwise `HealthDidNotImprove`). Bounty is capped (I5). A cancel that releases no maintenance margin fails (`NothingToCancel`), so a no-op cancel can't earn a bounty or hold the cooldown open (D-111). |
| **Rescuer sandwiching** its own rescue | Moving the book, filling the IOC at a bad price, profiting on the other side | The IOC's worst price is `limit_price`, and that must lie within `max_slippage_bps` of the mark (I7). The extraction is bounded by the band. Owners who want less exposure pick a narrower band (min 10 bps). |
| **Another user** | Touching someone else's Protection or escrow | Owner-only instructions use `has_one = owner`, plus PDA seeds that bind owner and trader (I2). `create_protection` derives the Phoenix trader PDA from owner and indices, so nobody can protect a trader they don't own. Tested in `m1_owner.rs` (`stranger_cannot_touch_…`, `create_protection_rejects_wrong_trader`). |
| **Fake Phoenix accounts** passed to `rescue` | Feeding the Guard false health or a different market | Phoenix, Hawkeye, log authority and global config are address-pinned. The orderbook, perp asset map, spline and index accounts must be owned by Phoenix. Hawkeye return data must come from the Hawkeye program ID. The orderbook's discriminant and symbol must match the request (`MarketMismatch`). The trader must equal `protection.trader`. |
| **Re-entrancy / duplicate rescue** | Two rescues for one risk event | Cooldown of at least `max(policy.cooldown_slots, config.min_cooldown_slots)` slots after every rescue. The policy floor is 5, so it can never be 0. Two rescues in one transaction fail as a whole (I8). The Solana runtime rejects cross-program re-entry (Phoenix → Guard). |
| **Admin** (`Config.admin`) | — | The admin's only power is `set_paused`, which stops rescues only. The admin cannot touch escrows, policies or positions. Owners can always exit (I6), and `i6_*` covers a paused Guard through the real `set_paused` instruction. |
| **Deploy front-runner** | Calling `initialize_config` first to become admin and set a fake bounty mint | Only the signer named as the Guard's upgrade authority in its own ProgramData (seeds-pinned PDA of the program ID, owned by the upgradeable loader) can initialise. An immutable program can't be initialised at all (D-110, `tests/admin.rs`). |
| **Owner** | Rescues are the owner's own choice | The owner can deactivate, change the policy, withdraw or close at any time, in any state (I6). Front-running a rescue with `update_policy` only makes that rescue fail, at the rescuer's cost. |

## Invariants and their tests

All run with `cargo test -p ripcord-guard` (see README). `fork_snapshot.rs` runs the **real Phoenix and Hawkeye binaries** on LiteSVM, using account state copied read-only from the local fork (D-109).

**The `fork_snapshot` rows need that local snapshot.** It is gitignored (8 MB of third-party binaries and mainnet data). In a clean clone those tests print `SKIP` and pass without running anything. Take a snapshot first (README). The rows from `rules`, `m1_owner` and `invariants` run anywhere. Recorded run: fork slot 477032394, all green (D-109).

| | Invariant | Enforced in | Tests |
|---|---|---|---|
| I1 | Never increases exposure: the `ReduceOnly` flag on every order, side opposite the position, position must shrink without flipping (`NotReduceOnly`); a cancel places nothing and leaves the position unchanged | `health.rs::{place_reduce_only, cancel_side}`, `rescue.rs` step 7 | `fork_snapshot::i1_landed_rescue_reduces_only_pays_bounty_and_blocks_duplicate` (1500 → 1200 lots, same side); `fork_snapshot::i1_cancel_removes_only_risk_increasing_orders_pays_and_cools_down` (only the same-side bid goes); `fork_snapshot::cancel_with_nothing_risk_increasing_is_refused`; `invariants::i1_cancel_kind_cannot_carry_an_order`; fork rescues D-108 |
| I2 | Only the stored trader; seeds bind owner and trader | account constraints | `invariants::i2_rescue_cannot_target_another_trader`; `m1_owner::stranger_cannot_touch_someone_elses_protection`, `create_protection_rejects_wrong_trader` |
| I3 | No rescue of a healthy account | `rules::at_risk` (exact cross-multiplication) | `rules::score_and_trigger`; `fork_snapshot::i3_healthy_account_cannot_be_rescued`, `i3_cancel_on_a_healthy_account_is_refused` |
| I4 | Step ≤ `max_step_bps`, window ≤ `max_total_bps`, cooldown | `rules::{max_step_lots, apply_window}`, `rescue.rs` step 2 | `rules::step_and_window`; `fork_snapshot::i4_step_and_window_caps`; `invariants::i8_*` |
| I5 | Bounty ≤ cap and ≤ escrow; escrow goes only to the rescuer's own token account (rescue) or the owner (withdraw/close) | `rules::bounty`, `token::authority = rescuer` | `invariants::i5_bounty_only_to_the_rescuers_own_token_account` (a foreign `rescuer_usdc`, a non-ATA escrow); `rules::bounty_caps`; `fork_snapshot::i1_…` checks escrow Δ = rescuer Δ = `total_bounty_paid`; `m1_owner` escrow tests |
| I6 | Owner can always exit | `set_active`, `update_policy`, `withdraw_escrow`, `close_protection` have no state preconditions | `invariants::i6_owner_can_always_exit` and `i6_close_returns_…` across 8 states (fresh, mid-cooldown, window exhausted, mode Paused, inactive, Guard paused, empty escrow, all at once); `i6_owner_stop_switches_actually_stop_rescues` |
| I7 | Limit price within `max_slippage_bps` of mark | `rules::limit_within_band` against Hawkeye `mark_price_ticks` | `rules::slippage_band`; `fork_snapshot::i7_slippage_band_against_live_mark` (one tick past the edge fails); the exact edge lands in `i1_…` |
| I8 | No duplicate rescue in one slot | cooldown and counter, checked `sub` | `invariants::i8_*` (5 tests); `fork_snapshot::i8_two_rescues_in_one_transaction` (atomic rollback), and the same-slot retry in `i1_…` |

Rules are in `rules.rs` as pure functions with checked or u128 math and no `unwrap()`. Overflow fails closed: `improved()` returns `None`, which becomes `MathOverflow` and never a pass.

## Known limitations

1. **`HealthDidNotImprove` on a thin book (D-108).** The improvement check is exact. A rescue whose own price impact re-marks the remaining position can fail with 6011 even though the order filled. That is intended: no bounty is paid for a trade that doesn't help. It shows on a healthy account too. On the snapshot, a 20% cut took the score from 207 to 166 (−41), below the conservative preset's `min_improvement` of 50. Mitigation is on the rescuer side: simulate first, and retry smaller or later.
2. **`CancelRiskIncreasing` scope (D-111).** It cancels the trader's resting orders on the position's own side in one market (Phoenix `CancelUpTo`). An opposite-side order larger than the position (which could flip it; at 2000 vs 1500 lots Phoenix added no margin for it), stop-loss/conditional/TWAP orders, and orders in other markets are left alone. Short positions use the same code path but are untested (the snapshot is long). Hawkeye views get dearer with resting orders: a cancel used about 497k CU and a `ReduceOnly` with one resting order 572k, so rescuers should send every rescue with the 1.4M limit. `Ladder` mode still returns `UnsupportedKind`.
3. ~~`initialize_config` is first-caller-wins.~~ Fixed in D-110: it is gated on the upgrade authority. The admin is fixed at init. Changing the upgrade authority later doesn't change `Config.admin`, and there is no admin-transfer instruction.
4. ~~No admin instruction toggles `Config.paused`.~~ Fixed in D-110: `set_paused(bool)`, admin-only, emits `GuardPausedChanged`.
5. **Fees: `protocol_fee_bps` is stored but not charged** (M6).
6. **`usdc_mint` is not pinned to `config.usdc_mint` in the owner instructions** (`fund_escrow`, `withdraw_escrow`, `close_protection`). This is not exploitable: the escrow must be the Protection's ATA for that mint and the owner signs. A different mint simply addresses a different, empty ATA. `create_protection` and `rescue` do pin it.
7. **USDC freeze authority.** If the USDC issuer freezes an escrow, withdraw and close fail. The trader can still take Phoenix authority back with `DelegateTrader`, which doesn't involve the Guard.
8. **Phoenix re-delegation is outside the Guard.** Taking authority back is Phoenix's `DelegateTrader`, signed by the owner wallet, and the Guard can't block it (Phoenix docs, SPEC §4). It isn't exercised in this repo's LiteSVM suite. The web app bundles it with `close_protection` (README).
9. **Health and mark come from Hawkeye.** The band and the improvement check trust Phoenix's own mark price. A manipulation of the Phoenix mark itself is out of scope.
10. **Worst price is Phoenix's to honour.** The Guard sets the IOC's `price_in_ticks` to the checked limit. That Phoenix never fills past it is Phoenix's matching rule. The landed rescue at the band edge shows the order fills within it, but the Guard doesn't re-derive the fill price.
11. **Snapshot tests modify the copied state.** To exercise the full path on a healthy fork account, `fork_snapshot.rs` resets the rescue counters, lowers `trigger_score` to the live score and sets `min_improvement` to 0, below the on-chain policy bounds of 300 and 10. It says so in its output. The cancel tests need resting orders, which the snapshot lacks. They temporarily swap the trader's `position_authority` bytes for a throwaway key, rest limit orders with Phoenix's own `PlaceLimitOrder`, then swap the Protection PDA back before calling the Guard. Everything else (Phoenix, Hawkeye, the market, the trader's position and collateral) is real.
