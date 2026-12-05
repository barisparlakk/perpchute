# STATUS — each agent updates only its own section, every session

_Last human sync: —_

## A — Guard (programs/) · owner Selim
- **Done:**
  - S1/S2 **GO** (D-101, D-102, D-104). Early IDL (D-105).
  - **M1** owner instructions (`m1_owner.rs`, 12 tests).
  - **M2** `rescue` (D-106, D-107).
  - **M4** fork rescues with B (D-108).
  - **M5:**
    - `invariants.rs`: I2 wrong trader, I5 bounty account, I6 owner exit in 8 states, I8 cooldown gates (10 tests, no Phoenix needed).
    - `fork_snapshot.rs`: the **full rescue on LiteSVM with real Phoenix/Hawkeye** from a read-only fork snapshot (D-109). Covers I3, I4, I7 band, a landed rescue (I1/I5; 1500 → 1200 lots, 276,613 CU) and I8 same-slot/same-tx duplicates. Needs the local snapshot; prints SKIP in a clean clone.
    - `cu_report.rs`.
    - `SECURITY.md` (threat model, I1–I8 → tests, 11 known limitations).
    - `README.md` (rescue account order, onboarding/exit tx, build/test, fork deploy, CU table).
  - **D-110:** `initialize_config` is gated on the program's upgrade authority, and there is a new admin `set_paused(bool)` (`tests/admin.rs`, 3 tests; 44 total green). New .so sha256 `1047020465dbc1ea…` (371,576 bytes), **not deployed on :8899** (B is running the demo there).
  - **D-111 (M6 stretch):** `rescue` kind `CancelRiskIncreasing` uses Phoenix `CancelUpTo` on the position's own side, signed by the Protection PDA. It places no order, the position is unchanged, maintenance margin must strictly drop (otherwise 6022 `NothingToCancel`), it pays `bounty_base`, and it starts the cooldown. Negatives first: 5 new tests, 43 green (D-110's "44" was a miscount of 38). New .so sha256 `0b29f803…611abe` (387,528 bytes, +15,952 over D-110), **not deployed on :8899**.
  - **D-112 (M6):** protocol fee. A share of each bounty (floor, at most 20%) is paid to the treasury, the admin's USDC ATA; the owner pays the same. New admin `set_protocol_fee`, also capped at init. Builder codes are **skipped**: Phoenix has no builder field on `PlaceMarketOrderDelegated`, only the separate Flight proxy program (D-112). **I6 Phoenix half:** the owner's `DelegateTrader` → owner makes both rescue kinds fail with Phoenix `IncorrectAuthority`; re-delegating restores them. README has an **architecture diagram** (mermaid) for the pitch. 51 tests green. New .so sha256 `e1e7fc73…ddae94` (396,120 bytes, +8,592 over D-111), **not deployed on :8899**.
  - **Shared, humans note:** IDL (errors 6018/6019), `RIPCORD_GUARD_PROGRAM_ID`, `USDC_MINT` fix (D-103).
- **Tell the humans (shared contract, D-110):** `packages/shared/idl/ripcord_guard.json` is regenerated.
  - `initialize_config` has a new 2nd account, `program_data`, and must be signed by the upgrade authority. B's `fork:guard` needs updating; to upgrade in place, extend the program account by 11,456 bytes first.
  - New `set_paused` instruction for the web admin, if wanted.
  - New errors 6020 `NotUpgradeAuthority` and 6021 `NotAdmin`, and a new event `GuardPausedChanged`.
- **Tell the humans (shared contract, D-111):** the IDL adds error 6022 `NothingToCancel`; there are no account changes. B: a cancel is `kind: cancelRiskIncreasing` with size 0 and price 0. **Send every rescue (either kind) with a 1.4M CU limit**: a ReduceOnly with one resting order used 572k. To upgrade on the fork, extend by 15,952 bytes or run `--fresh`.
- **Tell the humans (shared contract, D-112):** the IDL adds `set_protocol_fee`, the event `ProtocolFeeChanged`, a **last** field `protocol_fee` on `RescueExecuted` (B's parser ignores trailing bytes), and errors 6023 `ProtocolFeeTooHigh` and 6024 `InvalidTreasury`. The named `rescue` accounts are unchanged. B: at fee 0 nothing changes; with a fee, append ATA(admin, USDC) after the ATB accounts. To upgrade on the fork, extend by 8,592 bytes or run `--fresh`.
- **Next:** whatever the lead assigns.
- **Blocked:** —
- **Needs from others:** —
- **Program ID (fork):** `B2MAoFHCwkEp2jDWYENfZzYZQ8pD15aqyr3GMNp33vx8` (keypair `.keys/ripcord_guard-keypair.json`, gitignored).
- **Build/test** (WSL Ubuntu-24.04, from `programs/`): `anchor build && cargo test -p ripcord-guard -- --test-threads=1`. Fork snapshot: see `programs/ripcord-guard/README.md`.

## B — Rescuer + fork (rescuer/, scripts/) · owner Selim
- **Tell the humans (shared contract, D-212):** `RescueEvent` keeps every field. Its doc now says what each mode sets (replay: `rescuer = "replay:<bot>"`, protection/slot/signature null; cancel: `sizeLots "0"`). `fixtures/rescue-events.json` gained a fork cancel and a replay event, and its symbols are "SOL"/"BTC" as emitted (no "-PERP"). D's stream route and timeline work unchanged. D (cosmetic): show `replay:*` rescuer ids unshortened.
- **Done:** S4 **GO** (D-201): simulate [reduce-only order + Hawkeye view_margin] on real mainnet traders gives before/after tier and score, with no keys. S3 **GO** (D-202): native Windows Surfpool mainnet fork. A fresh fork trader registers, deposits and opens a ~10x SOL long. Mark crash: at_risk −7%, cancellable −8%, liquidatable −9%. A reduce-only rescue order fills at `liquidatable`, but into a stale cloned book: `crash.ts` must also move the book before M4 PnL numbers are honest.
- **Done (M1+M2):** `pnpm --filter @ripcord/rescuer shadow` / `fork`. Pieces: zod config, REST (shadow) and Hawkeye (fork) health sources, watchlist/discovery/top-N registry, Risk API planner with a local 5%-grid fallback, `events.jsonl` + SSE server on :8787. Routes: `GET /events` (SSE; `?format=json`), `/stats`, `/health`, **`/shadow/{authority}?sub=`** (health + plan + simulated before/after; hypothetical max-step reduce if below trigger). Shadow guard: fetch-level block on send methods (covers the Rise SDK) + no-signer assertion. 16 tests green. Live: 10 real mainnet traders simulated per pass (52–157k CU). `92dpVU…` sub 1 is **AtRisk live** (665); a simulated 25% reduce takes it to Safe (496).
- **Done (M3, D-203):** `fork:up` (Surfpool + mark keeper) → `fork:seed` (two identical twins) → `fork` → `fork:crash` (mark **and** book move) → `fork:reduce`. Fresh fork: twins Safe 194 → Cancellable 806 at −8%; a real 25% reduce-only fills (score 806 → 675, EC $22.11 → $19.78; no more stale-book gain).
  - [x] Fork sell gap fixed: refill now resets the spline fill cursors, so a reduce fills at −0.05% vs mark. Mids are anchored to the mark (D-203 amendment 2).
  - [x] Fork crash holds through trades (D-204): `movePrice` also moves the mark inputs (spot/perp/book) and the resting CLOB orders. Fresh fork: rescue fills at −0.07%, the mark stays at the crashed level, split screen AtRisk 558 vs Cancellable 738.
  - [x] **M3 sub-item:** `crash.ts` moves the book (spline mids × ratio + refill).
- **Done (M4 part 1, D-205):** fork executor against A's early IDL. `fork:guard` (`GUARD_SO` → fork) → `fork:protect` (config, protection + DelegateTrader in one tx, escrow) → `fork --preset conservative`. The rescue reaches the Guard's `NotImplemented` after its checks. On-chain policy enforced client-side, keeper paused around sends, 19 tests.
- **Done (M5, D-206):** Telegram notifier (plain Bot API, no new dependency): AtRisk warnings, "🪂 Ripcord pulled" receipts with before/after and bounty, `/start <wallet>` subscriptions; the token is never logged. Tested with a mocked API; not yet live.
- **Done (M4, D-207):** first end-to-end rescues on the fork. Two landed: 1125→900→720 lots, score 1334→1080→872 (Liquidatable→Cancellable), bounties 178,047 + 152,438 atoms paid from escrow, RescueExecuted → RescueEvent. Quote lot = USDC atom verified.
- **Done (M6, D-208):** `GUARD_SO=<A's .so> pnpm demo` is one command: fork (reused, or `--fresh`) → new twins → Guard protect (upgradeable deploy) → rescuer CLI → crash (1% steps, then 0.5% near the trigger) until the unprotected twin is Liquidatable → split screen + `rescuer/data/demo-last.json` → price restored. Fresh fork with A's 4fb2c4d (D-110): at −8% the protected twin is **Cancellable 687 / 960 lots** after 2 rescues ($0.44 bounties), the unprotected one **Liquidatable 1197 / 1500 lots**. Reuse runs are deterministic (identical scores run to run). Fixes: fork clients load the Rise snapshot once (its polling flooded Surfpool); a workaround for a Rise 0.12.1 bug where the RPC snapshot's `usdcMint` is PhUSD (that broke deposits at random); the executor fits the Guard's window cap. The IDL copy is refreshed from 4fb2c4d (`initialize_config` takes `program_data`). 26 tests.
- **Done (D-209):** the rescuer imports the Guard IDL from `packages/shared/idl/ripcord_guard.json`; the local copy is deleted.
- **Done (M7, D-210):** `--mode replay` (no chain, no keys). C's replayed liquidations → Guard gates (trigger, cooldown, max step on the *current* position, window cap, min improvement) → steps clamped like the fork executor → 3 seeded competing bots → `RescueEvent{mode:"replay"}` on `/events`, bot leaderboard on `/stats`, report on `/health`. Input: `--replay-file risk/data/replay/<preset>.json` (best), or Risk API `/replay/events` (approx; labelled fixture while it serves fixtures). 32/32 tests. Only run on a hand-made sample and a mock API so far, not on C's real data.
- **Done (D-211, pending A's PR #8):** CancelRiskIncreasing. The plan's cancels go first; otherwise a probe cancel, where the Guard's `NothingToCancel` (6022) means none, followed by reduce-only in the same call. 1.4M CU on every rescue. Shared IDL from `agent/a-guard` (+6022). Demo twins carry a resting same-side bid. Fresh-fork demo with A's 0b29f803 `.so`: cancel 710 → 457 (position untouched), then reduce-only 708 → 574; the unprotected twin ends Liquidatable 1214. Am. 1: a cancel that does not land never blocks the reduce (old Guard / UnsupportedKind safe). 35/35 tests. Reuse run: cancel 953 → 579; protected ends Cancellable 685, unprotected Liquidatable 1160.
- **Done (D-213): shadow re-check on live mainnet**, 4 Dec, public RPC, read-only.
  - Top 20 at preset trigger 800: 0 at risk.
  - With the demo trigger override 150: 18 real plans and 15 simulated before/after, e.g. WTIOIL short 479.6 → 360.3.
  - Top 40 after the fix: 22 plans, 22 sims, 0 resting orders on any trader. So cancel-first in shadow (REST orders → Cancel step first) is unit-tested only.
  - Fixed: a 1–3 lot position no longer gets an impossible "close 100%" plan.
  - Public RPC rate-limits a few simulations per pass.
- **Done (D-214):** short positions verified on the fork (`pnpm demo -- --side short`). Cancel took the ask (762 → 498, position untouched). Without orders: NothingToCancel, then 3 reduce-only buys, ending AtRisk 582 / −768 lots vs unprotected Liquidatable 1258.
- **Done:** `rescuer/README.md`: how to run shadow/fork/replay/demo, endpoints, per-mode RescueEvent, rescue logic, the 1.4M CU note, env names (no values), safety.
- **Next:** run replay on C's real 30-day file once I have it. Open: the D-207 `HealthDidNotImprove` flake (A).
- **Handoff (3 Dec, after M6):** All committed. Surfpool + keeper are up on :8899 (started by `pnpm demo`, detached), with A's latest Guard build (the demo prints its sha256). `pnpm demo` reuses it; `--fresh` restarts it (a cold start takes ~2–3 min on the public RPC). If something is stuck: `pnpm demo -- --stop-fork`, or kill `surfpool.exe` / `mark-keeper.mts` / `cli.ts --mode fork` via `Get-CimInstance Win32_Process`. Logs: `rescuer/data/fork/{demo-fork,keeper,demo-rescuer,surfpool}.log`.
- **Blocked:** —
- **Needs from others:** **C:** a copy of `risk/data/replay/<preset>.json` (3 presets) that B can read, either committed as a small results copy (C's Next #1) or via `/replay/events` serving it with `limit` ≥ 2,771; until then replay runs only on samples/fixtures. **C (finding, D-210 am. 1):** `replay.py` sizes steps as fractions of the *original* position; the Guard caps `step_bps` of the *current* one, so a 2nd 25%-of-original step gets clamped to 25% of what is left. Effect on prevented % unknown until replay runs on your file (it reports `clamped`). Helius RPC URL (Barış); the public RPC works for now. Fix `PHOENIX_PROGRAM_ID` in shared constants (`EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih`; A/humans, with USDC_MINT D-103). Guard IDL (A) for M4. **Contract question (humans):** Phoenix symbols are `SOL`, `BTC`, `PEARL`…; the shared fixtures say `SOL-PERP`. Rescuer emits Phoenix symbols as-is. D/C: please confirm or we add a DECISIONS entry. Mainnet note for C/pitch: top accounts cluster at score ~470–490, since max-leverage opens sit at IM = 2×MM, so the balanced trigger 800 rarely fires on mainnet today. Shadow has `--trigger` for demos (logged as a DEMO override). **Telegram (Selim/Barış):** create a free bot with @BotFather and put `TELEGRAM_BOT_TOKEN` (+ optional `TELEGRAM_CHAT_ID` for the demo chat) in `.env`. Please also add `TELEGRAM_CHAT_ID=` to `.env.example`; my agent can't read `.env*` files.
- **Fork:** `pnpm --filter @ripcord/rescuer fork:up` (`scripts/fork.sh`) → `http://127.0.0.1:8899` + mark keeper. `pnpm demo` reuses a running fork with new twins each run. If stopped without Ctrl-C, kill the leftover `surfpool.exe` and keeper `node.exe` (D-203). Also: A's WSL Surfpool would collide on :8899, so use another port (`--port`) or share one instance.

## C — Risk + replay lab (risk/) · owner Barış
- **Done (branch `agent/c-risk`, on main 7122fbc + 9 commits, Sat Dec 5):**
  - M1–M3 as before: every §7.3 route works; live `/risk`, `/plan` and `/markets/at-risk`. 30 days of real liquidations, 2,771 episodes (D-005, D-008).
  - **Step-sizing fix (issue #12 item 4, D-011).** Replay now sizes steps like the Guard:
    - whole base lots;
    - step bps of the **current** position;
    - window sum ≤ `maxTotalBps`; the window and the cooldown carry over between a trader's episodes;
    - `minImprovement` enforced.
    47 tests pass.
  - **Replay results for B** are committed in `risk/data/sample/replay/<preset>.json`: all 2,771 episodes, trader ids `anon-…` (pseudonyms), lot decimals included. **Verified with B's real loader:** `pnpm --filter @ripcord/rescuer start -- --mode replay --replay-file ../risk/data/sample/replay/conservative.json --preset conservative --once` accepts 5,841/5,841 steps (0 clamped, 0 rejected), and the leaderboard works.
  - **`/replay/summary` and `/replay/events` serve the real results** (`X-Ripcord-Source: replay-phoenix-rest`). Events `limit` goes up to 5000, with `offset` and an `X-Total-Count` header. Fixtures mode still serves the fixtures.
  - **HF Spaces prep:** `risk/scripts/hf_bundle.sh <dir>` builds a self-contained Space (Dockerfile, README with the Space config, code, fixtures, sample results). No secrets needed. Tested by running the bundle with an empty environment (`/health` and `/replay/*` OK). Docker itself was not run locally (the daemon is off).
- **Replay results (D-011; 4h horizon, 10 bps slippage assumed; Guard-accurate sizing):**

  | Preset | Prevented | (was) | Too late (<1 bar) | $ saved | $ saved, 1% trimmed | Median per episode | Median kept (prevented) |
  |---|---|---|---|---|---|---|---|
  | Conservative 700 | **42.8%** | 68.5% | 450 | $17.1k | $3.0k | ≈ $0 | 46.4% |
  | Balanced 800 | **33.1%** | 48.8% | 928 | $14.1k | −$0.3k | −$0.02 | 45.0% |
  | Aggressive 900 | **14.3%** | 16.2% | 1,886 | −$1.3k | −$0.3k | −$0.26 | 55.1% |

  D-009 proposed triggers 500 / 700 / 800: 61.2% / 44.6% / 35.7% (were 92.0 / 70.4 / 50.8).
  **Honest reading:** "$ saved" is still noise, dominated by a few whales. Pitch the prevented % and the position kept. **The 68.5% figure is gone: use 42.8% (conservative as defined today).**
  - `/markets/at-risk` smoke-tested live (VPN on): the first answer comes after ~3 min of warm-up (300 of the 1,421 watchlist traders), then the top 5 real accounts ranked by P(liq 1h); the top one is Cancellable 753.
  - **Snapshot logger running** since Sat Dec 5 ~22:00 Istanbul, every 5 min, stops by itself after 60h. Output: `risk/data/snapshots/*.jsonl`, log: `risk/data/snapshots.log`. Stop it with `pkill -f ripcord_risk.snapshot_logger`. It needs the VPN and the machine awake. **It shares Phoenix's rate limit, so stop it while recording the demo or running the API locally.**
- **Next:** read the logger's first false positives (trigger crossed, no liquidation) on Monday for the pitch.
  - M5 LightGBM is **not planned before the freeze**. The liquidated-only set has no negatives, and honest labels need the logger's forward data. The baseline stays the model (`model: "baseline"`).
- **Blocked:** none.
- **Needs from others:**
  - **Selim / B (bot leaderboard):**
    - The replay files are `risk/data/sample/replay/<preset>.json`. Under `pnpm --filter`, the cwd is `rescuer/`, so pass `../risk/data/sample/replay/<preset>.json` (verified).
    - Same format as before. Each step also has `step_bps` (of the current position); `frac_of_original` keeps its meaning.
    - Trader `authority` values are now `anon-…` strings, not pubkeys.
    - `rescuer/src/replay/load.ts` hardcodes `limit=1000` on the API path, so only `--replay-file` gives all 2,771. The API now allows up to 5000.
  - **Barış:**
    1. Replace 68.5% with **42.8%** in the pitch and submission text (see D-011). Selim is waiting on issue #12 for the file path: the reply there is yours to post.
    2. Decide D-009 (presets).
    3. Deploy the risk API to HF (steps below).
    4. Decide whether `/markets/at-risk` ships with a watchlist. `data/watchlist.json` lists real liquidated wallets and is not in the bundle, so the route returns `[]` on HF.
  - B/D (unchanged): `/risk` returns 404 for a wallet with no Phoenix account; `sizeLots` is in lots; symbols are bare.
- **HF Spaces deploy (Barış; free CPU, no secrets):**
  1. Sign in at huggingface.co. Create a Space at huggingface.co/new-space: name `perpchute-risk`, SDK **Docker → Blank**, hardware **CPU basic (free)**, public.
  2. Create a token at Settings → Access Tokens with **write** access. Use it only as the git password. Never put it in the repo or `.env.example`.
  3. In this repo (or `main` after the merge):
     `git clone https://huggingface.co/spaces/<hf-user>/perpchute-risk ~/perpchute-risk-space`
     `risk/scripts/hf_bundle.sh ~/perpchute-risk-space`
     `cd ~/perpchute-risk-space && git add -A && git commit -m "Deploy risk API" && git push` (user = your HF name, password = the token).
  4. The build takes about 3–5 min. The URL is `https://<hf-user>-perpchute-risk.hf.space`. Check `/health` and `/replay/summary?preset=conservative` (should say 42.8). Then set `RISK_API_URL` for web (Vercel) and the rescuer, and post the URL here.
  5. **[VERIFY] after deploy:** can HF reach `perp-api.phoenix.trade`? Locally we need a VPN. If `/risk/<wallet>` answers 503 there, the live routes are blocked from HF; `/replay/*` works either way (no Phoenix call).
  6. Redeploy after changes: re-run steps 3–4 (the script overwrites the code and data folders).
- **API URL:** — (local: `cd risk && uv run uvicorn ripcord_risk.api:app --port 8000`; tests: `uv run python -m pytest`)

## D — Web (web/) · owner Barış
- **Done:** S6 GO (D-004/006/007). M1 landing + design system. **M2 (f4a49cc):** `/shadow` (address form + traders recently active on Phoenix, read from chain), `/shadow/[authority]` and `/dashboard` (connected wallet) with risk gauge (tier, score vs preset trigger/target), collateral/MM, P(liq 1h) when the Risk API is live, positions with distance to liquidation, and "what Ripcord would do now" per preset. Data: `GET /api/trader/[authority]` = Phoenix REST via Rise (positions + margin, marks from `getLatestMarketsStats`) → Risk API `/risk` for P(liq) → Risk API `/plan`, else a labelled local estimate (`web/lib/plan.ts`). Fallback when REST is down: Hawkeye margin over Helius (no positions). Verified in the browser on real mainnet traders (cross and isolated subaccounts) and on the fixture account (demo badges).
- **Done (M3, d4c11f4):** `/protect`: lists the wallet's Phoenix subaccounts with delegation state (self / Ripcord / other, read from the trader account's position authority), preset cards + Advanced sliders within `POLICY_BOUNDS`, escrow input, "Guard can / can never" box, and a review panel that shows every instruction and account before signing. One tx = `create_protection` + `fund_escrow` + Phoenix `DelegateTrader(→ Protection PDA)`; revoke = `DelegateTrader(→ owner)` + `close_protection`. Header Fork/Mainnet switch (fork shown only with `NEXT_PUBLIC_FORK_ENABLED=1`). Mainnet is preview-only: the server never returns a tx for mainnet and the client refuses too. On fork, the server compiles + simulates the tx; the wallet only signs and the web sends to the fork. Also `/protect?owner=<addr>` = read-only preview. Guard client is a mock from SPEC §5 (`web/lib/guard.ts`, `// INTEGRATION:`), placeholder program ID, so signing stays disabled until A publishes the IDL. Verified: mainnet preview on a real trader, policy validation, fork error "local fork RPC is not running" shown when no validator.
- **Done (M4, c49b7ea):** rescue timeline on `/dashboard` (also shown before a wallet connects). `GET /api/rescues/stream` proxies the rescuer SSE `RESCUER_EVENTS_URL/events` (sends a `source` frame first, then passes B's frames through; accepts default `data:` frames or `event: rescue`). If the rescuer isn't reachable it replays `packages/shared/fixtures/rescue-events.json` on a loop with a "Demo data" badge and a "numbers are not real" line, and never mixes demo and live events. Newest rescue = hero card with animated score before → after, tier change, score bar to 1000, bounty / rescuer / slot / tx; older rescues listed below. Verified in the browser against a local mock rescuer on :8787 (live) and with it stopped (fixture fallback). **Fix (6fe65e9):** the local plan estimate now says why it is shown: planner offline (connection failed / no URL), too slow, can't reach Phoenix (503), or error N. With C's API answering in time the dashboard shows C's live plan + P(liq).
- **In progress:** nothing uncommitted. Paused for the usage limit before starting the issue #1 tasks.
- **Next:** (1) mark `USDC_MINT` in `web/lib/guard.ts` with `// INTEGRATION: switch to packages/shared USDC_MINT once A's fix lands`; (2) Phoenix invite gate: server route calling `/v1/invite/check/{wallet}` (look up the Rise call first), and on `/dashboard` + `/protect` show a clear "no Phoenix account / invite yet" state for non-whitelisted wallets; (3) then M5. Next DECISIONS entry is D-017 or later (A/B hold D-003..D-016 locally; C has D-009 on its branch).
- **Blocked:** nothing.
- **Needs from others:** **C:** `/plan` took 18 s and `/risk` sometimes 503s with Phoenix `HTTP 429` (orderbook fetches, e.g. `/v1/view/orderbook/ETH`) on DEarTs… even when the score is far below the trigger; the web waits 8 s, then shows "planner too slow". Skipping orderbooks when no rescue is needed would fix most of it. **B:** SSE frames as `data: <RescueEvent JSON>` (or `event: rescue`) on `GET /events`; tell me if you use another event name. **A:** Guard IDL + program ID in `packages/shared/idl/`; fix shared `USDC_MINT` (`EPjFWdw5…ZQsXS` is not a valid mint; real one is `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`). **A/B:** fork with a cloned, already-activated trader + `RPC_URL_FORK`. **Barış (human):** the mainnet demo wallet needs a real Phoenix invite.
- **Preview URL:** —

## Humans
- [ ] Barış: log in + register on hackathons.solana.com (submissions hidden until close)
- [ ] Barış: claim Helius free RPC perk → put URL in both `.env` files (never commit). B runs on public RPC until then.
- [x] Selim: Anchor 1.1.2 + Solana CLI 3.1.10 in WSL Ubuntu-24.04; Surfpool v1.9.0 native Windows
- [ ] Both: SPEC freeze 18:00 Thu
- [ ] Both: merge to main ≈10:00 / 22:00 daily (via PRs)
- [ ] Rule: only humans commit the root `pnpm-lock.yaml`, on `main`. Agents never commit it. Refresh after merging `agent/b-rescuer` (adds `zod`, `pino`).
- [ ] Rule: DECISIONS numbering. A = D-1xx, B = D-2xx, C/D continue sequentially from D-010.
- [ ] Barış/C/D: `USDC_MINT` was wrong in shared constants; correct is `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (fix lands with the A PR, D-103).
- [ ] Barış/D: a fresh Phoenix trader can't deposit without an invite (capability flags, D-202). The demo wallet needs a real Phoenix invite.
- [ ] Both: symbol naming. Proposal is Phoenix names (`SOL`) on the wire, with the web adding "-PERP"; the Guard checks `params.symbol` against the Phoenix orderbook symbol (#1).
- [ ] Both: `RescueEvent` gains `trader`, `pre_tier`, `post_tier` (D-105); update `types.ts` + fixture.
- [ ] Selim: free @BotFather token → `TELEGRAM_BOT_TOKEN` (+ optional `TELEGRAM_CHAT_ID`) in `rescuer/.env`; add `TELEGRAM_CHAT_ID=` to `.env.example`.
