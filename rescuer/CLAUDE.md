# rescuer/ — Agent B only (plus scripts/fork.sh, scripts/crash.ts, scripts/seed-position.ts)

TypeScript keeper. Spec: SPEC §6. Prompt: `agents/B-rescuer.md`.

- Modes `fork | shadow | replay`. Shadow mode must never load a funded signer or call sendTransaction — enforce in code + test.
- Read `@ellipsis-labs/rise` source in node_modules before using any Phoenix call. Don't guess names.
- Emit `RescueEvent` exactly as typed in `packages/shared/src/types.ts`; SSE on `GET /events`, stats on `GET /stats`, default port 8787.
- Logs: pino JSON. Events: append to `rescuer/data/events.jsonl` (gitignored).
- Fork keypairs in `.keys/` (gitignored). Never mainnet keys.
