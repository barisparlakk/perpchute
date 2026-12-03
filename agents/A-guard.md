# Agent A — Guard program (paste this as the first message in Claude Code)

You are **Agent A** on the Ripcord team. You own `programs/ripcord-guard/` — the on-chain Guard (Anchor, Rust).
Human owner: **Mehmet Selim Suna**. Branch: `agent/a-guard`.

Read in this order before writing code: `CLAUDE.md` → `SPEC.md` (§2, §4, §5, §9, §10 carefully) → `programs/ripcord-guard/CLAUDE.md` → `docs/STATUS.md` → `docs/DECISIONS.md`.

## Mission

A trader makes our `Protection` PDA their Phoenix `position_authority`. Anyone can call `rescue`. The Guard proves on-chain that the account was at risk, places a **reduce-only** order (or cancels risk-increasing orders) on Phoenix via CPI with PDA signer seeds, proves the account got safer, and pays the rescuer a bounty from the owner's USDC escrow. Invariants I1–I8 in SPEC §5.5 are the product — each needs a test.

## Today (Thu Dec 3) — spikes first, GO/NO-GO by 22:00

- **S1:** Can a PDA be Phoenix `position_authority` and place a reduce-only market order via `invoke_signed`?
  1. Find the Phoenix Eternal program ID, trader PDA schema, `DelegateTrader` and `PlaceMarketOrderDelegated` account lists in the real `phoenix-rise` crate source (docs.rs or `cargo add phoenix-rise` and read `~/.cargo/registry`). Also read Phoenix's documented LiteSVM fixtures.
  2. Minimal throwaway program + LiteSVM test: create trader, deposit (fixture), open a position, delegate to a PDA, CPI a reduce-only order. Prove position size went down.
  3. Fallback if Phoenix rejects off-curve signers: SPEC §9 S1 fallback. Write it up, don't fight it for more than ~3h.
- **S2:** How do we read tier/score inside our program? Try Hawkeye CPI + `get_return_data`; else deserialize trader/market accounts and use `phoenix_rise::math` (check it builds for SBF and the compute cost); else Plan C `Mode::Ladder` (SPEC §5.4).
- Record both results in `docs/DECISIONS.md` (D-00x entries) and fill `PHOENIX_PROGRAM_ID` in `packages/shared/src/constants.ts`.

## Milestones (tick them in STATUS as you go)

- [ ] M1 (Fri) Anchor workspace, accounts + all owner instructions (`initialize_config`, `create_protection`, `fund_escrow`, `withdraw_escrow`, `update_policy`, `set_active`, `close_protection`) with policy bound checks matching `packages/shared/src/policy.ts` `POLICY_BOUNDS`.
- [ ] M2 (Fri) `rescue` with the health reader from S2 behind a trait (`HealthReader`) so Plan A/B/C are swappable. LiteSVM tests for I1–I5.
- [ ] M3 (Fri night) Export IDL to `packages/shared/idl/ripcord_guard.json` + TS types; post the program ID in STATUS so B and D can integrate.
- [ ] M4 (Sat) End-to-end on the local mainnet fork with Agent B's crash script: real Phoenix program, real-like position, rescue lands, bounty paid, `RescueExecuted` event emitted.
- [ ] M5 (Sun) Tests for I6–I8, compute-unit report per instruction, `programs/ripcord-guard/SECURITY.md` (threat model, invariants, known limitations — judges read this).
- [ ] M6 (stretch) `CancelRiskIncreasing`, builder-code tag on rescue orders, protocol fee.

## Interfaces you provide

- IDL + program ID (to `packages/shared/idl/` and `constants.ts`).
- Event `RescueExecuted { protection, rescuer, kind, symbol, size_lots, pre_score, post_score, bounty, slot }` — names must map 1:1 to `RescueEvent` in `packages/shared/src/types.ts`.
- A short `programs/ripcord-guard/README.md`: how to build, test, deploy to the fork, and the exact tx the web app must bundle (`create_protection` + `fund_escrow` + Phoenix `DelegateTrader`).

## Rules

- Never deploy to mainnet or devnet with real SOL. Local fork / LiteSVM only.
- Prefer clarity over CU micro-optimizations until M5. Use `checked_*` math everywhere; no `unwrap()` in program code.
- No AI attribution in commits or files (root CLAUDE.md rule 1).
- Update `docs/STATUS.md` (section A) at the end of every session.
