# Ripcord — SPEC v0.1

> **Liquidators get paid when you lose. Rescuers get paid when you don't.**

Ripcord is an automatic liquidation-rescue protocol for **Phoenix perps** on Solana.
A trader delegates their Phoenix *position authority* to a Ripcord **Guard** PDA. The Guard
can only do things that *reduce* risk. A permissionless network of **rescuers** watches every
protected account and, when it gets close to liquidation, sends a `rescue` transaction. The Guard
checks on-chain that the account really was at risk and that the action made it safer, then pays the
rescuer a small bounty from the trader's prepaid escrow.

Hackathon: Solana *Perps and Prediction Markets* — main track (top 6).
Deadline: **Tue Dec 8, 4pm ET = Wed Dec 9 00:00 Istanbul.** Internal submit target: **Tue Dec 8 20:00 Istanbul.**
Budget: **$0.** No paid service, no mainnet deploy, no real funds at risk.

Status of this document: **v0.1 draft — freeze target Thu Dec 3 18:00.** After freeze, changes go through `docs/DECISIONS.md`.

---

## 0. How to read this

- Every item tagged **[VERIFY]** is something we believe from docs/SDK source but have not run yet. Day-1 spikes (§9) exist to turn every [VERIFY] into ✅ or a fallback.
- Sections §4–§7 are the contracts between the four agents. Build against the **mocks in `packages/shared/fixtures/`** until the real thing exists. Never block on another agent.

---

## 1. Problem → user

| | |
|---|---|
| **User** | Anyone holding a leveraged position on Phoenix perps (crypto, stocks, gold, oil, pre-IPO markets). |
| **Pain** | Phoenix notifications arrive *after* the fact. TP/SL closes the *whole* position at a fixed price. Between "fine" and "liquidated" there is nothing that acts for you while you sleep. Liquidation costs the penalty plus the whole position. |
| **Today's options** | Watch the screen all night, over-collateralize (wasted capital), or full stop-loss (exit the trade completely on a wick). |
| **Ripcord** | Partial, minimal, verified de-risking: cancel risk-increasing orders, then trim just enough of the position to get back to a safe tier. You keep the trade. |
| **Why now / why it doesn't exist** | Colosseum Copilot: no project combines Phoenix/Jupiter perps with automatic de-risking plus delegated keeper permissions. Phoenix's new delegation model (`position_authority`) is what makes it possible without custody. |

---

## 2. Why Solana (judging criterion — keep these lines in the pitch)

1. **Phoenix is fully on-chain** — order book, margin and risk state are readable accounts, so the Guard can verify risk *inside the transaction* instead of trusting an off-chain bot.
2. **CPI composability** — the Guard places reduce-only orders on Phoenix as a PDA signer. One atomic tx: check risk → act → re-check → pay bounty. If anything fails, nothing happens.
3. **~400ms slots + sub-cent fees** — a rescue can land seconds before a liquidation, and micro-bounties (cents) are economical. On Ethereum L1 this design is not viable.
4. **Non-custodial by construction** — the position authority *cannot* withdraw, deposit or re-delegate on Phoenix. Worst case of a Guard bug = an unnecessary partial close, never stolen funds.

---

## 3. System overview

```
                     ┌──────────────────────────── web (D) ────────────────────────────┐
                     │ Next.js · wallet adapter (Solflare first) · protect / dashboard │
                     │ shadow explorer · replay lab · rescuer leaderboard · Blink      │
                     └───────▲───────────────────────▲───────────────────────▲─────────┘
                             │ IDL + RPC             │ REST                  │ SSE / JSON
┌────────────── programs (A) ┴──────┐   ┌──── risk (C) ┴─────────┐   ┌───── rescuer (B) ┴──────────────┐
│ ripcord_guard (Anchor)            │   │ FastAPI                 │   │ TS keeper                        │
│  Protection PDA = Phoenix         │◄──┤ /risk /plan /replay     │◄──┤ watcher → planner → executor     │
│  position_authority               │   │ baseline + LightGBM     │   │ modes: fork | shadow | replay    │
│  rescue(): check → CPI → check    │   │ replay lab (backtest)   │   │ notifier (Telegram)              │
│         → pay bounty              │   └─────────────────────────┘   └──────────────┬───────────────────┘
└──────────────┬────────────────────┘                                                │ rescue tx
               │ CPI (invoke_signed)                                                 │
        ┌──────▼──────────────────────┐                                              │
        │ Phoenix Eternal (perps)     │◄─────────────────────────────────────────────┘
        │ Hawkeye (read-only margin)  │   local mainnet fork (Surfpool / test-validator) or LiteSVM
        └─────────────────────────────┘
```

**Where each part runs (all free):**

| Part | Demo / dev | Public deployment |
|---|---|---|
| Guard program | Local mainnet fork (Surfpool or `solana-test-validator --clone`) + LiteSVM tests | Not deployed to mainnet (costs SOL). The README says so openly. |
| Rescuer | Local, against the fork (live mode) and mainnet RPC (shadow mode, read + simulate only) | Optional: shadow mode on a free host |
| Risk API | Local | Hugging Face Spaces (free CPU, Docker) or Render free |
| Web | Local | Vercel Hobby. Public site runs **shadow mode + replay lab + live risk** on real mainnet data; "fork mode" toggle for local demo |
| RPC | Helius free perk (1 month) + public mainnet RPC as fallback | same |
| Alerts | Telegram bot (free) | same |

---

## 4. Phoenix facts we rely on

| Fact | Source / status |
|---|---|
| Program: **Phoenix Eternal** (`ETERNAL_PROGRAM_ID` in `phoenix-rise`), mainnet only, no devnet | Rust SDK `types/src/trader_key.rs` ✅ |
| Trader PDA seeds: `["trader", authority, pda_schema]` where the schema encodes `pda_index` and `subaccount_index` | Rust SDK ✅ (exact schema bytes [VERIFY]) |
| Subaccount 0 = cross margin; subaccount > 0 = isolated, max 1 position | Docs ✅ |
| `DelegateTrader` sets `position_authority`; signed by the authority. TS: `client.ixs.buildDelegateTrader({ traderWallet, traderPdaIndex: 0, traderSubaccountIndex: 0, newPositionAuthority })` | Docs ✅ |
| Position authority **can** place/cancel orders; **cannot** `WithdrawFunds`, `DepositFunds`, `DelegateTrader` | Docs ✅ |
| Delegated CPI variants exist: `PlaceMarketOrderDelegated`, `SetTraderCapabilitiesDelegated` | Docs ✅ — PDA (off-curve) signer accepted [VERIFY — spike S1] |
| Order flag `ReduceOnly = 128` (1 << 7) | Rust SDK `ix/src/types.rs` ✅ |
| Risk tiers: `Safe, AtRisk, Cancellable, Liquidatable, BackstopLiquidatable, HighRisk`; risk score ≈ `maintenance_margin / effective_collateral × 1000` | Docs ✅ (exact formula [VERIFY]) |
| **Hawkeye** read-only program for margin/liquidation views: `RiSeVw3ZjNfsaXPRb4mgaqYaEEt41pNNJoDvVh7pgQj` | Docs ✅ — CPI + return data usable from our program [VERIFY — spike S2] |
| Margin math available in Rust (`phoenix_rise::math::{margin, margin_calc, leverage_tiers, portfolio}`) | Rust SDK ✅ — compiles to SBF? [VERIFY — spike S2 fallback] |
| REST (public, no key): `https://perp-api.phoenix.trade` — trader state, `/trader/{authority}/pnl`, candles, order history, collateral history | Docs + SDK ✅ (liquidation history endpoint [VERIFY — spike S5]) |
| WebSocket trader-state stream (`wss://api.phoenix.trade/ws` in SDK docstring) | [VERIFY] |
| TS SDK `@ellipsis-labs/rise`, Rust `phoenix-rise` | ✅ |
| LiteSVM test fixtures documented | Docs ✅ |
| Builder codes ("Flight") | Docs ✅ — usable from CPI? stretch |
| Geo: US / UK / Canada barred | Docs ✅ (team is in Turkey) |

---

## 5. Guard program — `programs/ripcord-guard` (Agent A)

Anchor (Rust). Program name `ripcord_guard`.

### 5.1 Accounts

```rust
#[account] pub struct Config {           // PDA ["config"]
    pub admin: Pubkey,
    pub paused: bool,                     // global kill switch (admin)
    pub min_cooldown_slots: u32,          // floor for every policy
    pub protocol_fee_bps: u16,            // 0 for hackathon; field exists for the business model
    pub usdc_mint: Pubkey,
    pub bump: u8,
}

#[account] pub struct Protection {       // PDA ["protection", owner, trader]
    pub owner: Pubkey,                    // Phoenix authority (the trader's wallet)
    pub trader: Pubkey,                   // Phoenix trader PDA being protected
    pub pda_index: u8,
    pub subaccount_index: u8,
    pub policy: Policy,
    pub active: bool,
    pub last_rescue_slot: u64,
    pub window_start_slot: u64,           // rolling 24h window for max_total_bps
    pub window_reduced_bps: u16,
    pub rescues: u32,
    pub total_reduced_notional: u64,      // quote atoms
    pub total_bounty_paid: u64,           // USDC atoms
    pub bump: u8,
}
// Escrow: USDC ATA owned by the Protection PDA (bounty budget, prepaid by owner)

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct Policy {
    pub mode: Mode,                       // Auto | Ladder | Paused
    pub trigger_score: u16,               // e.g. 800  (1000 ≈ liquidatable)
    pub target_score: u16,                // e.g. 600  rescue aims below this
    pub min_improvement: u16,             // post_score must be <= pre_score - this
    pub max_step_bps: u16,                // max fraction of a position closed per rescue (e.g. 2500 = 25%)
    pub max_total_bps: u16,               // max fraction closed per 24h window (e.g. 7500)
    pub cooldown_slots: u32,              // e.g. 25 (~10s)
    pub max_slippage_bps: u16,            // limit price band vs mark (e.g. 100 = 1%)
    pub bounty_base: u64,                 // USDC atoms, e.g. 50_000 = $0.05
    pub bounty_bps: u16,                  // of notional reduced, e.g. 10 = 0.1%
    pub bounty_cap: u64,                  // USDC atoms per rescue
    pub ladder: [LadderRung; 4],          // only for Mode::Ladder (fallback trigger, see §5.4)
}
pub struct LadderRung { pub symbol: [u8; 16], pub trigger_price: u64, pub reduce_bps: u16, pub is_long: bool }
```

Presets used by the web app (`packages/shared/src/policy.ts`): **Conservative** (trigger 700, target 500, step 20%), **Balanced** (800/600/25%), **Aggressive** (900/750/35%).

### 5.2 Instructions

| Ix | Signer | What it does |
|---|---|---|
| `initialize_config` | admin | Creates `Config`. |
| `create_protection(policy, pda_index, subaccount_index)` | owner | Derives the Phoenix trader PDA from owner + indices, creates `Protection` + escrow ATA, validates policy bounds. **The web app bundles Phoenix `DelegateTrader(newPositionAuthority = Protection PDA)` in the same tx.** |
| `fund_escrow(amount)` / `withdraw_escrow(amount)` | owner | Bounty budget in/out. |
| `update_policy(policy)` | owner | Validates bounds again. |
| `set_active(bool)` | owner | Pause/resume this protection. |
| `close_protection` | owner | Returns escrow + rent. Web bundles Phoenix `DelegateTrader(newPositionAuthority = owner)` to take authority back. |
| `rescue(RescueParams)` | **anyone** (rescuer) | See §5.3. |

```rust
pub struct RescueParams {
    pub kind: RescueKind,        // CancelRiskIncreasing | ReduceOnly
    pub symbol: [u8; 16],
    pub size_lots: u64,          // for ReduceOnly
    pub limit_price: u64,        // worst acceptable price (ticks)
}
```

### 5.3 `rescue` — the core

```
1  load Config (not paused) + Protection (active, mode != Paused)
2  require  now_slot - last_rescue_slot >= max(policy.cooldown_slots, config.min_cooldown_slots)
3  pre = read_health(trader)                       // Hawkeye CPI or local math (§5.4)
4  require  pre.score >= policy.trigger_score      // or ladder rung crossed (Mode::Ladder)
5  validate action
     ReduceOnly:  flags include ReduceOnly (128); side opposite to position;
                  size_lots <= position * max_step_bps;  window cap not exceeded;
                  limit_price within max_slippage_bps of mark
     CancelRiskIncreasing: only orders that are NOT reduce-only and on the position's side (or any order if flat-increasing)
6  CPI Phoenix (PlaceMarketOrderDelegated / cancel) with signer seeds ["protection", owner, trader, bump]
7  post = read_health(trader)
8  require  post.score + policy.min_improvement <= pre.score   (ReduceOnly)
           OR open-order margin decreased                      (Cancel)
9  bounty = min(bounty_base + notional_reduced * bounty_bps / 10_000, bounty_cap, escrow_balance)
   transfer escrow → rescuer USDC ATA
10 update counters, emit RescueExecuted { protection, rescuer, kind, symbol, size_lots, pre_score, post_score, bounty, slot }
```

### 5.4 Reading health on-chain (decided by spike S2)

1. **Plan A:** CPI into Hawkeye, read return data → `{tier, score, mm, effective_collateral}`.
2. **Plan B:** deserialize the Phoenix trader + market accounts directly and compute the score with `phoenix_rise::math` (if it builds for SBF and fits the compute budget).
3. **Plan C (fallback, always shippable):** `Mode::Ladder` — the user sets per-position trigger prices; the Guard reads the on-chain mark/oracle price and checks the rung is crossed. Post-check = position size decreased. Less smart, still fully on-chain-verified.

### 5.5 Security invariants (tests must prove each)

- I1 The Guard can never increase exposure: every order it places has `ReduceOnly`; the side is checked against the position.
- I2 Only the trader stored in `Protection` can be touched; the PDA seeds bind owner + trader.
- I3 `rescue` on a healthy account fails (no bounty farming).
- I4 Size per rescue ≤ `max_step_bps`, per window ≤ `max_total_bps`; cooldown enforced.
- I5 Bounty ≤ cap and ≤ escrow; the escrow can only go to the rescuer (rescue) or the owner (withdraw/close).
- I6 Owner can always exit: `set_active(false)`, `close_protection`, and Phoenix re-delegation work in every state.
- I7 Rescuer cannot sandwich the trade beyond `max_slippage_bps` (limit price band).
- I8 Re-entrancy / duplicate rescue in the same slot is impossible (cooldown + counter).

Tests: LiteSVM unit tests per invariant (mock Phoenix where needed) + one end-to-end on the fork with real Phoenix.

---

## 6. Rescuer — `rescuer/` (Agent B)

TypeScript, Node ≥ 20, pnpm. Libraries: `@ellipsis-labs/rise`, `@solana/web3.js` (or `@solana/kit` if Rise uses it — follow Rise), Anchor TS client from the Guard IDL, `grammy` (Telegram), `zod`, `pino`.

```
src/
  config.ts        env + zod validation
  watcher/         Phoenix WS + REST: trader state, marks, open orders for every protected trader
  registry/        list of protected traders (fork: getProgramAccounts on Guard; shadow: watchlist file / top-N accounts)
  planner/         calls Risk API POST /plan; local fallback = minimal reduce that reaches target_score
  executor/        builds + sends `rescue` tx (fork mode); retries, priority fee = 0 on fork
  shadow/          builds the equivalent Phoenix reduce-only order "as the trader" and runs
                   simulateTransaction(sigVerify:false, replaceRecentBlockhash:true) on mainnet → before/after health
  events/          append-only events.jsonl + SSE server (GET /events, GET /stats)
  notifier/        Telegram: "⚠️ AtRisk", "🪂 Ripcord pulled: closed 25% BTC-PERP, score 870→540, bounty $0.21"
  cli.ts           `ripcord-rescuer --mode fork|shadow|replay`
```

**Modes**

| Mode | Chain | Sends tx? | Purpose |
|---|---|---|---|
| `fork` | local mainnet fork | yes | The real rescue demo. |
| `shadow` | mainnet (read + simulate) | **never** | "What Ripcord would do right now" for real accounts, $0, no keys with funds. |
| `replay` | none | no | Feeds historical ticks from the Risk API to exercise planner/executor logic. |

**Crash scenario script** (`scripts/crash.ts`, owned by B): on the fork, move the mark/oracle price of one market by −X% step by step (spike S3 decides how: Surfpool `surfnet_setAccount` cheatcode or overriding the oracle account), so the demo position goes Safe → AtRisk → (rescued) → Safe. A twin account without Ripcord gets liquidated in the same run.

---

## 7. Risk engine + replay lab — `risk/` (Agent C)

Python 3.11, `uv`, FastAPI, pandas/polars, LightGBM, scikit-learn, httpx.

### 7.1 Models

- **Baseline (ship first):** first-passage probability. With `d = |ln(liq_price / mark)|`, realized vol `σ` (per √hour, from candles), horizon `T`:
  `P(liq within T) ≈ 2·Φ(−d / (σ·√T))` (driftless reflection principle). Also expose Phoenix's own tier and score.
- **ML v1:** LightGBM classifier → `P(Liquidatable within 1h)`, isotonic-calibrated. Features: score, d/σ, leverage, market, realized vol (5m/1h/24h), funding, order-book depth near liq price, open-order margin, time of day/weekend. Labels from historical position snapshots (liquidated vs not).
- **Planner:** smallest reduce fraction `f` (grid 5%…max_step) such that `P(liq | f) ≤ target` and `score_after ≤ target_score`, with slippage estimated from the L2 book. Cancel risk-increasing orders first if that alone is enough.

### 7.2 Replay lab (the headline number)

For every Phoenix liquidation in the data window: replay the path with Ripcord policy *X* on — when would it have triggered, what would it have closed, at what slippage, what bounty.
Report:
- **Liquidations prevented** (count, %) and **$ saved** = avoided penalty + collateral kept − slippage − bounties.
- **False-positive cost**: rescues on positions that would have recovered (opportunity cost). Honest numbers beat inflated ones.
- Per preset (Conservative / Balanced / Aggressive) + per market.

Data sources (spike S5): Phoenix REST (candles, trader state, order/collateral history), liquidation events from on-chain logs via Helius free RPC if there is no REST endpoint. Cache everything to `risk/data/` (gitignored, plus a small committed sample).

### 7.3 API (contract — B and D build against `packages/shared/fixtures/*.json`)

```
GET  /health                                   → { ok, model_version, data_through }
GET  /risk/{authority}?pda_index=0&sub=0       → RiskSnapshot
POST /plan   { authority, pda_index, sub, policy } → RescuePlan
GET  /replay/summary?preset=balanced           → ReplaySummary
GET  /replay/events?preset=balanced&limit=100  → ReplayEvent[]
GET  /markets/at-risk?limit=20                 → RiskSnapshot[]   (landing page "at risk right now")
```

TypeScript types live in `packages/shared/src/types.ts`; Python mirrors them with pydantic in `risk/ripcord_risk/schemas.py`. **The TS file is the source of truth.**

---

## 8. Web — `web/` (Agent D)

Next.js 15 (App Router), TypeScript, Tailwind, shadcn/ui, Solana wallet adapter (**Solflare first**, Phantom, Backpack), Recharts, Rise TS SDK. Deployed on Vercel Hobby.

| Route | What |
|---|---|
| `/` | Hero + tagline · live "positions at risk on Phoenix right now" (`/markets/at-risk`) · replay-lab headline number · how it works in 3 steps |
| `/protect` | Connect wallet → list your Phoenix trader accounts → preset or custom policy → one tx: `create_protection` + `fund_escrow` + Phoenix `DelegateTrader`. Network switch: **Fork (local)** / **Mainnet (shadow only, alerts)** |
| `/dashboard` | Risk gauge (tier, score, P(liq 1h)), distance to liquidation, escrow balance, rescue timeline (SSE from rescuer), pause / revoke |
| `/shadow/[authority]` | Paste any Phoenix trader → current risk + "what Ripcord would do now" with simulated before/after |
| `/replay` | Replay-lab charts per preset and market |
| `/rescuers` | Leaderboard (bounties earned, rescues) + "run your own rescuer" docs |
| `/api/actions/protect` | Solana Action / Blink: "Protect my Phoenix account" (stretch) |

Design: dark, calm, safety-orange accent (parachute). No trading UI — Ripcord is a safety layer, not an exchange.

---

## 9. Day-1 spikes (Thu Dec 3) — GO/NO-GO by 22:00

| # | Owner | Question | Fallback if NO |
|---|---|---|---|
| S1 | A | Can a PDA be Phoenix `position_authority` and place a reduce-only market order via `invoke_signed` CPI? (LiteSVM with Phoenix fixtures, then fork) | Rescuer holds a dedicated hot key as position authority + Guard used as on-chain policy checker in the same tx (weaker but demo-able) |
| S2 | A | Read tier/score on-chain: Hawkeye CPI return data? else Rust margin math in SBF within compute budget? | Plan C `Mode::Ladder` (§5.4) |
| S3 | B | Run a local mainnet fork with Phoenix (Surfpool or `solana-test-validator --clone`) and move a market's price to trigger AtRisk | LiteSVM scenario + recorded replay for the video |
| S4 | B | `simulateTransaction(sigVerify:false)` of a reduce-only order for a real mainnet trader returns post-state we can turn into health | Compute post-health off-chain with Rise math from the simulated position change |
| S5 | C | Where is Phoenix liquidation history? (REST endpoint, or on-chain logs via Helius) How far back? | Synthetic liquidations from candles + known leverage tiers; label clearly as simulated |
| S6 | D | Rise TS SDK in the browser (bundling), wallet adapter + Solflare, read a real trader's state; does a Phoenix account need an invite code? | Server route proxies Rise calls |

Write the result of each spike in `docs/DECISIONS.md` (one entry each).

---

## 10. Timeline (Istanbul time)

| Day | Goal | Exit criteria |
|---|---|---|
| **Thu Dec 3** | SPEC freeze 18:00 · repo + agents running · spikes S1–S6 · hackathon registration | Every spike has a GO / fallback in DECISIONS.md |
| **Fri Dec 4** | Every component works alone | A: Guard compiles, invariant tests I1–I5 green on LiteSVM · B: shadow mode prints real mainnet at-risk accounts · C: baseline `/risk` live on real data · D: web shows live risk for a real trader. **Friday demo = live risk scores** |
| **Sat Dec 5** | **First full rescue on the fork** | Crash script → rescuer fires → Guard verifies → position back to Safe → bounty paid → event visible in web |
| **Sun Dec 6** | Integrate + deploy + numbers | Vercel + HF Spaces live · replay-lab numbers for 3 presets · ML v1 vs baseline · twin-account (with vs without Ripcord) run recorded |
| **Mon Dec 7** | Polish | README, architecture diagram, pitch deck, 3-min video, security notes, all invariant tests green |
| **Tue Dec 8** | Buffer | **Submit by 20:00.** Freeze features at 12:00 |

**Cut lines (in this order):** Blink → Telegram → `CancelRiskIncreasing` → ML v1 (keep baseline) → rescuer leaderboard → custom policy UI (presets only).
**Never cut:** Guard + rescue on the fork · replay-lab number · shadow mode.

---

## 11. Demo script (3 min)

1. **Hook (15s):** "Last month, N Phoenix positions were liquidated. Every one of those traders got the notification *after*." (number from replay lab)
2. **Protect (30s):** Solflare → choose *Balanced* → one signature. Show that the Guard can't withdraw.
3. **Crash (60s):** split screen, two identical positions on the fork. Price −12%. Left (no Ripcord): liquidated. Right: score 870 → rescuer pulls the ripcord → 25% closed → score 540 → Telegram ping → bounty $0.21.
4. **Proof (30s):** replay lab — "$X saved across N real liquidations, Y% prevented, false-positive cost Z".
5. **Real accounts (20s):** shadow mode on a live mainnet trader.
6. **Why Solana + business (25s):** on-chain verification via CPI, 400ms slots, micro-bounties; revenue = protocol fee on bounties / builder code.

---

## 12. Business model (one slide)

- Protocol fee on bounties (`protocol_fee_bps`), later builder-code revenue on rescue orders.
- Rescuer network = open keeper market (like liquidators, but paid to *prevent* losses).
- Distribution: Phoenix front-ends and wallets (Solflare) integrate "Protect" as a toggle.

---

## 13. Out of scope (say so in README)

Mainnet deployment, audits, cross-venue (Jupiter/Drift), prediction markets, auto top-ups from wallet (authority cannot deposit — would need a separate signed approval flow).
