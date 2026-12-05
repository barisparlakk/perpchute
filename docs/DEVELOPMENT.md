# Development setup

How to set up a machine and how the team worked on this repo. For what PerpChute is and how to run it, see the [README](../README.md).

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
| `ripcord-a` | [`agents/A-guard.md`](../agents/A-guard.md) |
| `ripcord-b` | [`agents/B-rescuer.md`](../agents/B-rescuer.md) |
| `ripcord-c` | [`agents/C-risk.md`](../agents/C-risk.md) |
| `ripcord-d` | [`agents/D-web.md`](../agents/D-web.md) |

Coordination lives in [`docs/STATUS.md`](STATUS.md) (each agent's section) and [`docs/DECISIONS.md`](DECISIONS.md) (append-only). Humans merge agent branches into `main` around 10:00 and 22:00, and every agent rebases on `main` at the start of a session.

