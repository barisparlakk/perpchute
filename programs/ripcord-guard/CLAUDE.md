# programs/ripcord-guard — Agent A only

Anchor program `ripcord_guard`. Spec: SPEC §5. Prompt: `agents/A-guard.md`.

- Tests: LiteSVM for unit/invariant tests (`tests/`), local fork for end-to-end. One test per invariant I1–I8, named `i1_never_increases_exposure`, etc.
- Health reading sits behind a `HealthReader` trait (Hawkeye CPI / local math / ladder) — decided in DECISIONS.md after spike S2.
- Policy bounds must match `packages/shared/src/policy.ts` `POLICY_BOUNDS`. If you change one, change both and log it.
- After every IDL change: copy `target/idl/ripcord_guard.json` to `packages/shared/idl/` and note it in STATUS.
- Checked math only, no `unwrap()`, explicit error codes (`RipcordError::NotAtRisk`, `CooldownActive`, `StepTooLarge`, `NotReduceOnly`, `HealthDidNotImprove`, …).
- Never deploy outside the local fork / LiteSVM.
