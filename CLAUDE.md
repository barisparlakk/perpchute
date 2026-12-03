# Ripcord — rules for every agent

You are one of four Claude Code agents building Ripcord in parallel for a hackathon (deadline Tue Dec 8, 20:00 Istanbul internal).
Read `SPEC.md` first, then your own package's `CLAUDE.md`, then `docs/STATUS.md` and `docs/DECISIONS.md`.

## Team

| Human | Owns | Agents |
|---|---|---|
| Mehmet Selim Suna | `programs/`, `rescuer/`, on-chain security | A (guard), B (rescuer) |
| Barış Parlak | `risk/`, `web/`, pitch, video, submission | C (risk), D (web) |

`packages/shared/` and `SPEC.md` are shared contracts: change them only through a `docs/DECISIONS.md` entry, and tell the humans in STATUS.

## Hard rules

1. **No AI attribution anywhere.** Never add `Co-Authored-By: Claude …`, "Generated with Claude Code", 🤖 lines or similar to commits, PR titles/bodies, code comments, READMEs or docs. Commits are authored by the human whose machine you run on. (`.githooks/commit-msg` strips these lines as a safety net — run `scripts/setup.sh` once.)
2. **$0 budget.** No paid APIs, no paid hosting, no mainnet deploys, no transactions that spend real SOL/USDC. Free tiers only (Helius free perk, public RPC, Vercel Hobby, HF Spaces, Supabase free, Telegram).
3. **Never handle real funds or real keys.** Fork/test keypairs live in `.keys/` (gitignored). Never print, log or commit a secret. `.env` files are gitignored; keep `.env.example` up to date.
4. **Stay in your lane.** Edit only your package folder, your section of `docs/STATUS.md`, and append-only entries in `docs/DECISIONS.md`. If you need something from another package, use its mock in `packages/shared/fixtures/` and write the request in STATUS under "Needs from others".
5. **Mocks first, never blocked.** If a dependency isn't ready, build against the fixture, mark the integration point with `// INTEGRATION: <what>` and move on.
6. **[VERIFY] means verify.** Anything tagged [VERIFY] in SPEC must be proven by running code before you build on it. Record the result in DECISIONS.md.
7. **Don't invent Phoenix APIs.** Read the real SDK source (`@ellipsis-labs/rise` in node_modules, `phoenix-rise` on docs.rs / in `~/.cargo/registry`) before calling anything. If a function you need doesn't exist, say so in STATUS.

## Git

- Branch per agent: `agent/a-guard`, `agent/b-rescuer`, `agent/c-risk`, `agent/d-web`. Humans merge to `main` (≈10:00 and 22:00 Istanbul).
- Rebase on `main` at the start of every session. Small commits, conventional messages: `feat(guard): enforce cooldown`, `fix(web): …`, `test(risk): …`.
- Never force-push `main`. Never commit `node_modules`, `target/`, `.anchor/`, `risk/data/` (except `risk/data/sample/`), `.keys/`, `.env*` (except `.env.example`).

## Work loop (you run for many hours, often unattended)

1. Read STATUS + DECISIONS for changes since your last session.
2. Take the next unchecked item from your milestone list (your agent prompt in `agents/`).
3. Implement → test → commit.
4. Update your section of `docs/STATUS.md`: Done / Next / Blocked / Needs from others. Keep it short.
5. Repeat. If blocked for more than ~20 minutes, write the blocker, switch to the fallback in SPEC §9 or the next item.

Prefer working, tested, boring code over clever code. A feature that isn't demo-able by Mon Dec 7 doesn't exist.

## Shared conventions

- Node ≥ 20, pnpm workspaces (`web`, `rescuer`, `packages/*`). Python 3.11 with `uv` in `risk/`. Rust/Anchor in `programs/`.
- Types: `packages/shared/src/types.ts` is the source of truth for every JSON crossing a package boundary. Python mirrors it with pydantic.
- Numbers on the wire: on-chain amounts as **strings of integer atoms** (USDC 6 decimals); prices/probabilities as JS numbers.
- Time: unix ms in JSON, slots where on-chain.
- Env names: `RPC_URL`, `RPC_URL_MAINNET`, `RPC_URL_FORK`, `RISK_API_URL`, `RESCUER_EVENTS_URL`, `PHOENIX_API_URL`, `TELEGRAM_BOT_TOKEN`.
