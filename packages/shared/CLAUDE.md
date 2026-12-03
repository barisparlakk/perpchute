# packages/shared — shared contract (all agents read, changes need a DECISIONS.md entry)

- `src/types.ts` — source of truth for every cross-package JSON shape.
- `src/policy.ts` — presets + bounds (must match the Guard).
- `src/constants.ts` — program IDs, flags, URLs (fill TODOs from spikes).
- `fixtures/*.json` — FAKE data for building before integration. Never show it as real.
- `idl/` — Guard IDL, copied here by Agent A after every change.
