<p align="center"><img src="docs/media/brand/perpchute-app-icon.svg" width="96" alt="PerpChute logo"></p>

<h1 align="center">PerpChute</h1>

<p align="center"><b>Liquidators get paid when you lose. Rescuers get paid when you don't.</b></p>

PerpChute is a parachute for your perp: liquidation rescue for [Phoenix](https://phoenix.trade) perpetuals on Solana. Before your account is liquidated, PerpChute cancels the orders that add risk or trims the position just enough to get back to safety. An on-chain Guard program checks every rescue, before and after, and pays the rescuer a small bounty. You keep the trade.

**Live site:** [www.perpchute.com](https://www.perpchute.com) · **Demo video:** [youtu.be/2gALyBf4Leo](https://youtu.be/2gALyBf4Leo) · **Technical walkthrough:** [youtu.be/0JqSzKzHmbM](https://youtu.be/0JqSzKzHmbM) · **Risk API:** [perpchute-risk on HF](https://barisparlak-perpchute-risk.hf.space/docs) · Built from scratch for the Solana *Perps and Prediction Markets* hackathon (first commit 3 Dec 2026).

![PerpChute homepage](docs/media/homepage.jpg)

## The problem

On a perps exchange, liquidation is all or nothing. Miss one move while you sleep and the whole position is closed, plus a penalty. Liquidators are paid when that happens. The tools that could act for you usually need your keys or unlimited trading rights, which is a bigger risk than the liquidation.

## How it works

1. **Delegate, don't deposit.** The trader points their Phoenix position authority at a **Protection account** (a PDA of the Guard program), sets a policy and funds a small USDC bounty escrow. Collateral never leaves Phoenix.
2. **Rescuers keep watch.** Anyone can run a rescuer. When an account crosses its trigger score, the first rescuer to act sends a `rescue` transaction.
3. **Verified on-chain, paid per save.** In one transaction the Guard:
   - asks Phoenix's own margin engine (Hawkeye) whether the account is really at risk;
   - cancels the resting orders that add risk, or places a capped reduce-only order;
   - asks Hawkeye again, and reverts the whole transaction unless health improved;
   - pays the rescuer 0.05 USDC + 10 bps of the risk removed, from the owner's escrow.

The owner can leave at any time: delegating back to their wallet makes every rescue fail.

```mermaid
flowchart LR
    owner["Trader wallet"] -- "DelegateTrader → Protection PDA" --> trader
    rescuer["Rescuer (anyone)"] -- "rescue tx" --> rescue
    subgraph guard["PerpChute Guard"]
        rescue["rescue(): 1 at risk? 2 act 3 safer? 4 pay"]
        escrow[("Bounty escrow")]
    end
    subgraph phoenix["Phoenix perps"]
        trader["Trader account"]
        hawkeye["Hawkeye margin views"]
    end
    rescue -- "CPI: margin before / after" --> hawkeye
    rescue -- "CPI signed by the PDA: CancelUpTo or reduce-only IOC" --> trader
    escrow -- "bounty" --> rescuer
```

The full diagram, the account contract and the compute units are in [`programs/ripcord-guard/README.md`](programs/ripcord-guard/README.md).

## Results

**Replay on real Phoenix data.** 2,771 real liquidations from 3 Nov to 3 Dec 2026, replayed through the Guard's exact rules (whole lots, step caps against the current position, 24 h window, cooldown):

| Preset (trigger score) | Liquidations prevented | Median position kept |
|---|---|---|
| **Conservative (700)** | **42.8%** (1,186 of 2,771) | 46.4% |
| Balanced (800) | 33.1% (917) | 45.0% |
| Aggressive (900) | 14.3% (396) | 55.1% |

With the conservative preset, 33.2% of these positions were still open 12 hours after the trigger, and rescuers would have been paid $2,753.71 in bounties over 5,841 rescue steps (simulated).

Method and caveats: [`docs/DECISIONS.md`](docs/DECISIONS.md) (D-011) and [`risk/DATA.md`](risk/DATA.md). Explore every replayed liquidation in the [Replay lab](https://www.perpchute.com/replay).

**Real rescues against the real Phoenix program** (local fork of Solana mainnet):

| Run | Result |
|---|---|
| Long, cancel at −6% | score 755 → 472, Cancellable → **Safe**, position untouched, bounty $0.05 |
| Long, reduce at −7.5% | 300 lots closed, 745 → 599, bounty $0.23 |
| Short, cancel then reduce | 724 → 472, then 300 lots closed, 722 → 582 |
| End of a split-screen demo | protected twin **AtRisk 600, 1,200 lots kept** · unprotected twin **Liquidatable 1,297** |

Each rescue also sent a Telegram warning and receipt to the trader's phone. **Shadow mode** ran the same planner against the top 40 leveraged traders on live mainnet, read-only: 22 real rescue plans built and simulated.

## Security

The Protection PDA can only place and cancel orders: Phoenix itself refuses withdrawals, deposits and re-delegation from a position authority. On top of that, the Guard enforces reduce-only orders that never flip the position, cooldowns, a maximum step, a rolling cap, a slippage band and a bounty cap. The worst case for a Guard bug is an unneeded partial close, never lost collateral.

Threat model, the eight invariants and the tests that cover each one: [`programs/ripcord-guard/SECURITY.md`](programs/ripcord-guard/SECURITY.md).

## What's in the repo

| Path | What | Tests |
|---|---|---|
| [`programs/ripcord-guard`](programs/ripcord-guard) | Anchor Guard program: Phoenix + Hawkeye CPI, 10 instructions, protocol fee, admin pause | 51 (LiteSVM, some with the real Phoenix and Hawkeye binaries) |
| [`rescuer/`](rescuer) | Rescuer bot: shadow, fork, replay and demo modes; cancel-first planner; Telegram alerts; SSE events | 39 |
| [`risk/`](risk) | Risk API (FastAPI) and the replay lab on real Phoenix liquidations | 65 |
| [`web/`](web) | Next.js app: protect, dashboard, shadow explorer, replay lab, rescuers | — |
| [`packages/shared`](packages/shared) | Types, presets, constants, Guard IDL | — |

155 tests in all, run by CI on every push to `main`.

"Ripcord" was the project's codename, so code identifiers (`ripcord-guard`, `@ripcord/*`) keep it.

## Built with

- **Phoenix Rise**: [`@ellipsis-labs/rise`](https://www.npmjs.com/package/@ellipsis-labs/rise) in the rescuer and the web app, and `phoenix-rise-ix` for the Guard's CPI into Phoenix. The Guard reads margin through Phoenix's Hawkeye risk engine.
- **Solana**: Anchor 1.1.2, LiteSVM for tests, Surfpool for the local mainnet fork, `@solana/kit`.
- **Wallets**: Solana wallet adapter with Solflare.
- **Web**: Next.js 15 and React 19 on Vercel.
- **Risk API**: Python, FastAPI, NumPy, pandas and SciPy, on a Hugging Face Space.
- **Alerts**: Telegram Bot API.

## Run it

```bash
pnpm install

# Live mainnet, read-only: plan rescues for the 20 riskiest Phoenix traders
pnpm --filter @ripcord/rescuer shadow -- --once --top 20

# Full rescue on a local mainnet fork (Surfpool): protected vs unprotected split screen
GUARD_SO=programs/target/deploy/ripcord_guard.so pnpm demo -- --fresh
pnpm demo -- --side short          # short positions: the price rallies instead

# Replay the bot against real liquidations
pnpm --filter @ripcord/rescuer replay -- --replay-file ../risk/data/sample/replay/conservative.json --once
```

Build and test the Guard (Anchor 1.1.2): `cd programs && anchor build && cargo test -p ripcord-guard -- --test-threads=1`. Risk API: `cd risk && uv run pytest`. Machine setup and how the team worked: [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md).

## Honesty notes

- The Guard is not deployed to devnet or mainnet yet: deploying to mainnet costs SOL, and Phoenix is not on devnet. Every rescue above ran on a local fork of mainnet with the real Phoenix and Hawkeye programs. The program ID on the fork is `B2MAoFHCwkEp2jDWYENfZzYZQ8pD15aqyr3GMNp33vx8`.
- The public site runs in shadow mode: it reads real Phoenix accounts and shows what PerpChute would do, but never sends a transaction. Every number on it has a badge saying where it comes from.
- Not audited. Hackathon code.
