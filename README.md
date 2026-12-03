# 🪂 Ripcord

**Liquidators get paid when you lose. Rescuers get paid when you don't.**

Ripcord is an automatic liquidation-rescue protocol for Phoenix perps on Solana. Delegate your Phoenix position authority to the Ripcord Guard. The Guard can only reduce risk. When your account gets close to liquidation, a permissionless rescuer trims just enough of the position to get you back to safety. The Guard verifies on-chain that you really were at risk and that you're safer afterwards, then pays the rescuer a small bounty.

> Built for the Solana *Perps and Prediction Markets* hackathon. Full design: [`SPEC.md`](SPEC.md).

| Package | What | Owner |
|---|---|---|
| `programs/ripcord-guard` | Anchor Guard program (Phoenix CPI, invariants) | Selim |
| `rescuer/` | Keeper: watcher → planner → executor; fork + shadow modes; Telegram | Selim |
| `risk/` | Risk API (baseline + LightGBM) and replay lab | Barış |
| `web/` | Next.js app: protect, dashboard, shadow explorer, replay lab | Barış |
| `packages/shared` | Types, presets, constants, fixtures, IDL | shared contract |

---

## Setup (once per machine)

```bash
git clone <repo> ripcord && cd ripcord
bash scripts/setup.sh        # git hooks (strip AI attribution), .env, .keys/
```

Toolchain: Node ≥ 20 + pnpm, Rust + Anchor + Solana CLI (+ Surfpool), Python 3.11 + uv.

## Start the agents (4 Claude Code sessions)

Each agent works in its **own git worktree** so they never step on each other's files:

```bash
# Selim's machine
git worktree add ../ripcord-a -b agent/a-guard
git worktree add ../ripcord-b -b agent/b-rescuer
# Barış's machine
git worktree add ../ripcord-c -b agent/c-risk
git worktree add ../ripcord-d -b agent/d-web
```

Then in each worktree: run `bash scripts/setup.sh`, start `claude`, and paste the matching prompt as the first message:

| Worktree | Prompt |
|---|---|
| `ripcord-a` | [`agents/A-guard.md`](agents/A-guard.md) |
| `ripcord-b` | [`agents/B-rescuer.md`](agents/B-rescuer.md) |
| `ripcord-c` | [`agents/C-risk.md`](agents/C-risk.md) |
| `ripcord-d` | [`agents/D-web.md`](agents/D-web.md) |

Coordination lives in [`docs/STATUS.md`](docs/STATUS.md) (each agent's section) and [`docs/DECISIONS.md`](docs/DECISIONS.md) (append-only). Humans merge agent branches into `main` around 10:00 and 22:00, and every agent rebases on `main` at the start of a session.

## Honesty notes

- The Guard is not deployed to mainnet (that costs SOL). The full rescue runs on a local mainnet fork. The public site shows shadow mode (simulated rescues on real accounts) and replay-lab results on real Phoenix data.
- Not audited. Hackathon code.
