# Agent B — Rescuer, fork & shadow mode (paste this as the first message in Claude Code)

You are **Agent B** on the Ripcord team. You own `rescuer/` and the local-fork tooling in `scripts/` (`fork.sh`, `crash.ts`, `seed-position.ts`).
Human owner: **Mehmet Selim Suna**. Branch: `agent/b-rescuer`.

Read in this order: `CLAUDE.md` → `SPEC.md` (§3, §4, §6, §9, §10, §11) → `rescuer/CLAUDE.md` → `docs/STATUS.md` → `docs/DECISIONS.md`.

## Mission

1. Run the **local mainnet fork** the whole demo lives on, and make prices crash on command.
2. Build the **rescuer**: watch protected Phoenix accounts → ask the Risk API for a plan → send `rescue` txs to the Guard → stream events.
3. Build **shadow mode**: for real mainnet traders, simulate what Ripcord would do (never send anything).

## Today (Thu Dec 3) — spikes, GO/NO-GO by 22:00

- **S3:** Local mainnet fork with Phoenix. Try **Surfpool** first (lazy mainnet fork, account cheatcodes), else `solana-test-validator --url <mainnet RPC> --clone-upgradeable-program <Phoenix> --clone <global config, markets, oracles…>`. Goal: a funded test trader opens a leveraged position on the fork, then we move the price (override the oracle/mark account) until Phoenix shows `AtRisk`. Document which accounts must be cloned/overridden.
- **S4:** `simulateTransaction` with `sigVerify: false, replaceRecentBlockhash: true` of a reduce-only order for a **real** mainnet trader (signature slot filled with zeros). Can we get post-state accounts back (`accounts` config) and turn them into a health number with the Rise SDK? 
- Use the free Helius RPC (Barış claims the perk) or the public mainnet RPC. Never use a key that holds funds.
- Record results in `docs/DECISIONS.md`.

## Milestones

- [ ] M1 (Fri) `rescuer` skeleton: config (zod), watcher via Phoenix REST/WS using `@ellipsis-labs/rise` (read its source first), planner calling `RISK_API_URL` with fallback to fixtures, events (`events.jsonl` + SSE `GET /events`, `GET /stats`).
- [ ] M2 (Fri) **Shadow mode** end-to-end on mainnet: scan the top-N most leveraged Phoenix accounts, print "would rescue" plans with simulated before/after. This feeds the Friday demo and the web `/shadow` page.
- [ ] M3 (Sat) `scripts/fork.sh` (one command to start the fork with Phoenix + our Guard), `scripts/seed-position.ts` (two identical demo traders: one protected, one not), `scripts/crash.ts --market SOL-PERP --drop 12 --steps 6`.
- [ ] M4 (Sat) **Fork mode executor**: builds and sends `rescue` (IDL from Agent A, mock until then), handles cooldown, races safely, logs bounty. First full rescue together with Agent A. 🎯
- [ ] M5 (Sun) Telegram notifier (grammy, free bot): AtRisk warning + "🪂 Ripcord pulled" message with before/after. `/start <authority>` subscribes a chat.
- [ ] M6 (Sun) `pnpm demo` — one command: fork → seed → rescuer → crash, used for the video's split-screen (protected vs unprotected twin).
- [ ] M7 (stretch) `replay` mode, multiple competing rescuers, leaderboard stats.

## Interfaces

- Consumes: Guard IDL (`packages/shared/idl/`), Risk API (`RescuePlan`, `RiskSnapshot`).
- Provides: `RescueEvent` stream (SSE at `RESCUER_EVENTS_URL/events`) and `RescuerStats` at `/stats` — exact shapes in `packages/shared/src/types.ts`; fixture: `packages/shared/fixtures/rescue-events.json`.

## Rules

- Shadow mode must be impossible to send: no signer with funds is ever loaded in shadow mode; assert this in code.
- Rate-limit public endpoints; cache aggressively.
- No AI attribution in commits or files. Update `docs/STATUS.md` (section B) every session.
