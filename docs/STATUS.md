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
- **Done (branch `agent/c-risk`, rebased on main 5001ef8, Sat Dec 5):**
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
- **Done (Sat Dec 5, evening, D-013):**
  - **Pitch figures:** `risk/notebooks/replay.ipynb` and `risk/notebooks/figures/replay_outcomes.png`, `replay_position_kept.png` and `replay_warning_time.png` (85–96 kB each). Rebuild: `uv run --group analysis python notebooks/build_replay_notebook.py`.
  - **Caveat for the pitch:** "prevented" = no liquidation within 4h. Of those, 22% / 25% / 35% are liquidated 4–12h later (the 24h cap is used up). Still open after 12h: **33.2% / 24.9% / 9.3%**. Suggested line: "42.8% not liquidated within 4h; 33.2% still open after 12h".
  - **M5 LightGBM: does not beat the baseline, so the baseline stays.** Test days Nov 26 – Dec 3: Brier 0.1424 vs 0.1433 (95% interval includes 0), AUC 0.875 for both. The baseline errs on the cautious side (warns a little early). Details and the plot (`figures/m5_reliability.png`) are in D-013. A good ML pitch line: "we tried to beat the closed form and couldn't; it's transparent, calibrated, and needs no training data".
- **Done (Sun Dec 6):** `/replay/summary` and `/replay/events` now default to **conservative** (42.8%), the pitch headline; before, a bare request returned balanced (33.1%). Explicit `?preset=` still works. `/plan` keeps its balanced default because it is a live policy, not the replay headline. 50 tests pass. **The HF Space needs a redeploy** (step 6 below) after this merges to `main`.
- **Done (Sun Dec 6, D-014, for Agent E / #25):**
  - `/replay/summary` now has `stillOpen12hPct` (optional in `packages/shared` types; conservative 33.24).
  - Fixed P(liq) = 0.0 for every account after a failed σ fetch (Phoenix 429): last good σ → per-market default.
  - `RIPCORD_WATCHLIST_REFS` lets a host get the watchlist as a secret.
- **Done (Mon Dec 7, D-015, issue #35 P0 1):** Phoenix 429s no longer break `/risk`. A shared client with TTL caches (trader 30 s, σ 5 min, book 10 s); a 429 retries ≤ 3 tries within 3 s, honouring Retry-After; a failed refresh serves the last good answer (≤ 15 min) with `stale: true` and `ageMs` instead of a 503. A trader never seen before still gets a 503 while Phoenix is rate-limiting. 59 tests pass. HF needs a redeploy after the merge.
- **Next:** read the logger's first false positives (trigger crossed, no liquidation) on Monday for the pitch. M5 could be revisited with the logger's real-account labels after the hackathon.
- **Blocked:** none.
- **Needs from others:**
  - **Humans:** `packages/shared/src/types.ts` changed: optional `ReplaySummary.stillOpen12hPct` (D-014); optional `RiskSnapshot.stale` and `ageMs` (D-015, omitted when fresh; the web may show "data from N s ago").
  - **Barış:** decide whether the production Risk API (HF Space) gets a watchlist for `/markets/at-risk`. If yes:
    1. `cd risk && uv run python -m ripcord_risk.at_risk refs` writes `risk/data/watchlist_refs.txt`.
    2. In the Space, go to Settings → Variables and secrets → **New secret**, name `RIPCORD_WATCHLIST_REFS`, and paste the file content.
    3. Restart the Space.

    [VERIFY] that HF accepts a 14.7 kB secret. If not, run `refs 100`.
    The first answer comes ~3 min after a start, and the scan uses Phoenix's rate limit from HF's IP.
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
- **HF Spaces deploy (Barış; Gradio SDK, CPU basic = free, no secrets).** HF marks the Docker SDK as paid, so the Space uses the **Gradio SDK**. `app.py` serves the unchanged FastAPI app, so every route keeps its path, and adds a small overview page at `/ui` (`/` redirects there). Verified locally: the bundle in a fresh Python 3.11 venv (`pip install -r requirements.txt gradio==5.50.0`), `python app.py` with an empty environment. `/health` OK, `/replay/summary?preset=conservative` = 42.8 with 2,771 episodes, `/replay/events` = 2,771, `/ui` 200, `/docs` 200.
  1. Sign in at huggingface.co. Create a Space at huggingface.co/new-space: name `perpchute-risk`, SDK **Gradio → Blank**, hardware **CPU basic (free)**, public.
  2. Create a token at Settings → Access Tokens with **write** access. Use it only as the git password. Never put it in the repo or `.env.example`.
  3. In this repo (on `main` after the merge):
     `git clone https://huggingface.co/spaces/<hf-user>/perpchute-risk ~/perpchute-risk-space`
     `risk/scripts/hf_bundle.sh ~/perpchute-risk-space`
     `cd ~/perpchute-risk-space && git add -A && git commit -m "Deploy risk API" && git push` (user = your HF name, password = the token).
     The bundle's README sets `sdk: gradio`, `sdk_version: 5.50.0`, `python_version: "3.11"` and `app_file: app.py`; it overwrites the README that HF created.
  4. The build takes a few minutes. `app.py` binds to `GRADIO_SERVER_NAME`/`GRADIO_SERVER_PORT` (default 0.0.0.0:7860), never `PORT`. The Space page shows `/ui`. The API base is `https://<hf-user>-perpchute-risk.hf.space` (e.g. `…/health`, `…/replay/summary?preset=conservative` → 42.8). Set `RISK_API_URL` for web (Vercel) and the rescuer to that base, and post it here.
  5. **[VERIFY] after deploy:** can HF reach `perp-api.phoenix.trade`? Locally we need a VPN. If `/risk/<wallet>` answers 503 there, the live routes are blocked from HF; `/replay/*` works either way (no Phoenix call). Note that a 503 saying "HTTP 429" is only Phoenix's rate limit: the at-risk warm-up scan uses it for ~3 min after a start.
  6. Redeploy after changes: re-run step 3 (the script overwrites the code and data folders).
- **API URL:** — (local: `cd risk && uv run uvicorn ripcord_risk.api:app --port 8000`; tests: `uv run python -m pytest`)

## D — Web (web/) · owner Barış
- **Done (Thu):** S6 GO, M1 landing, M2 `/dashboard` + `/shadow` on real mainnet traders, M3 `/protect` (preview + review panel), M4 rescue timeline from the rescuer SSE with fixture fallback. Details in git history (f4a49cc, d4c11f4, c49b7ea).
- **Done (Sat Dec 5):**
  - **Real Guard wired (8aca975).** `web/lib/guard.ts` builds `create_protection`, `fund_escrow`, `close_protection` from `packages/shared/idl/ripcord_guard.json` by account name (order, writable/signer flags, discriminators); program ID = IDL address (`GUARD_PROGRAM_ID` overrides); `USDC_MINT` from shared. Protect = `create_protection` → `DelegateTrader(→ PDA)` → `fund_escrow`; revoke = `DelegateTrader(→ owner)` → ATA `CreateIdempotent` (owner's USDC account must exist for `close_protection`) → `close_protection`. The web never reads Rise's exchange snapshot `usdcMint`, so the Rise 0.12.1 PhUSD bug (D-208) doesn't apply. Fork tx is refused unless `NEXT_PUBLIC_FORK_ENABLED=1`; blockers for: Guard not deployed, config not initialised, trader missing, USDC short for the escrow, simulation failed (Guard errors decoded from the IDL).
  - **How it's verified:** `web/scripts/guard-conformance.ts` passes: `create_protection` and `fund_escrow` are byte-identical (data + accounts + roles) to B's fork-tested `rescuer/src/executor/guard.ts` for all presets; `close_protection` matches the IDL. Mainnet preview checked in the browser on a live trader (protect and revoke bundles show the right accounts). **Not simulated and never landed on a fork:** there is no Surfpool, no `ripcord_guard.so` and no fork on Barış's Mac. The 3-instruction protect bundle and the revoke bundle are unproven on-chain until someone runs them (see Needs).
  - **Timeline (039ec5e, 7ee00da):** Cancel/Reduce chip on every rescue; cancel reads "Risky orders cancelled on SOL-PERP, position untouched"; reduce reads "Position trimmed: reduce-only close of N lots SOL-PERP". Symbols get "-PERP" for display only. `replay:steady` renders as "Replay bot · steady". Shadow rescues say "would deploy (simulated)".
  - **Rename (c135c2a, D-010):** visible name PerpChute everywhere in `web/` (header, title, copy, footer, "PerpChute deployed"), Open Graph/Twitter metadata, generated OG image `/opengraph-image`, SVG icon. Code names unchanged.
  - **No-Phoenix-access state (affa254):** `GET /api/phoenix/access/<wallet>` → Phoenix `/v1/invite/check/{wallet}`. Finding: wallets that trade on Phoenix today answer `whitelisted: false`, so "no invite" also requires the wallet's trader account (pda 0, sub 0) to be missing on mainnet. Errors = "unknown" → normal flow. `/dashboard` and `/protect` show a "This wallet doesn't have Phoenix access yet" card (mainnet only; fork wallets skip the check).
  - **Deploy prep:** `next build` passes; `pnpm install --frozen-lockfile` passes with the committed lockfile; rescue SSE capped at `maxDuration = 60` (EventSource reconnects, events dedupe by id).
- **Deploy steps for Barış (Vercel Hobby, nothing to buy):**
  1. vercel.com → Add New → Project → import `barisparlakk/perpchute`. Branch: `main` (after the D PR is merged).
  2. **Root Directory: `web`**. Framework: Next.js (auto). Keep "Include files outside the root directory" **on** (the web imports `packages/shared`). Install/build commands: leave the defaults (Vercel sees the root `pnpm-lock.yaml` and runs pnpm).
  3. Environment variables (Production + Preview), from the table below. Minimum for a working public site: `RPC_URL_MAINNET`, `NEXT_PUBLIC_SITE_URL`. Leave `NEXT_PUBLIC_FORK_ENABLED` unset.
  4. Deploy. Check `/`, `/shadow`, `/shadow/<a live trader>`, `/protect?owner=<a live trader>` (preview), `/dashboard` (timeline shows "Demo data" until `RESCUER_EVENTS_URL` is set).
  5. Project → Settings → Domains → add `perpchute.com` (and `www.perpchute.com`). Send Selim the DNS records Vercel shows (A `76.76.21.21` for the apex, CNAME `cname.vercel-dns.com` for www, or whatever Vercel lists).
- **Env vars (`web/.env.example` is behind a permission deny for agents, so it was NOT updated; this table is current. Barış: please paste the two new lines into it):**

  | Name | Where | Value |
  |---|---|---|
  | `RPC_URL_MAINNET` | server | Helius free URL (secret). Falls back to `RPC_URL` |
  | `PHOENIX_API_URL` | server | `https://perp-api.phoenix.trade` (default) |
  | `RISK_API_URL` | server | C's HF Space URL; unset = labelled local estimate |
  | `RESCUER_EVENTS_URL` | server | rescuer base URL (`/events` SSE); unset = fixture timeline with "Demo data" badge |
  | `RPC_URL_FORK` | server | local only, `http://127.0.0.1:8899` |
  | `GUARD_PROGRAM_ID` | server | optional override of the IDL address |
  | `NEXT_PUBLIC_SITE_URL` | public | **new**: `https://perpchute.com` (Open Graph base URL) |
  | `NEXT_PUBLIC_USE_FIXTURES` | public | `1` = fixtures only (demo badge). Unset on Vercel |
  | `NEXT_PUBLIC_DEFAULT_NETWORK` | public | `mainnet` |
  | `NEXT_PUBLIC_FORK_ENABLED` | public | `1` only on the local demo machine; **never on Vercel** (server refuses fork txs without it) |
  | `NEXT_PUBLIC_TELEGRAM_BOT` | public | optional bot username for "Enable alerts" |
  | — | — | Never set `NEXT_PUBLIC_SOLANA_RPC_URL` (Rise reads it and would ship the RPC key to browsers) |
- **Fallback state (agreed with Selim):** the public site is preview-only on `/protect` anyway (mainnet). The rescue timeline on Vercel (where the rescuer isn't reachable) replays `web/data/recorded-rescues.jsonl` with a "Recorded · fork demo" badge when that file is committed (3278bf4; copy B's `rescuer/data/events.jsonl` from a rehearsal, fork events only), else the shared fixture with "Demo data". Nothing invented is committed: the file isn't there yet.
- **Also (3278bf4):** `/dashboard` reads the real protection status (subaccounts delegated to a Protection) instead of a fixed "Not active" (not checked with a connected wallet; uses the same accounts route as `/protect`). D-012 records the invite finding.
- **Done (Sat night, after PR #14):**
  - **`/replay` (2df9b48)** from C's real results. `web/lib/replay.ts`: Risk API `/replay/summary` + `/replay/events` → committed `risk/data/sample/replay/<preset>.json` (same event mapping as `replay_store.py`; traced into the Vercel bundle) → labelled fixture. Preset cards with conservative first (42.8%, 1,186 of 2,771), net saved, bounties + slippage, median warning, too-late count, liquidations per day by outcome (SVG), by-market bars, and every episode, filterable by prevented / rescued-but-liquidated / no rescue and sorted by loss at stake. Badge "Real Phoenix data" only when `dataSource` is `phoenix-rest`/`onchain-logs`. The landing headline uses conservative and no longer shows a false-positive stat (not measurable on a liquidated-only set).
  - **`/rescuers` (8d48ca2):** rescuer `/stats` (fork rescuers or replay bots, labelled from `/health` mode, never mixed) → aggregated `web/data/recorded-rescues.jsonl` → fixture fork events with "Demo data". Not checked against a live rescuer (none running here).
  - **M6 (6acfeb5):** mobile nav row (nav was hidden on phones), demo-mode banner (mainnet = shadow mode, never sends; fork = local copy of mainnet), loading skeleton, error boundary, 404. `/`, `/replay`, `/protect`, `/shadow/…`, `/dashboard` checked at 375 px: no horizontal scroll.
- **Done (Sun Dec 6, night):**
  - **Recorded rescues on the public timeline (f458e45):** `web/data/recorded-rescues.jsonl` = B's `rescuer/fixtures/recorded-rescues.jsonl` from PR #15, verbatim (4 fork rescues). Without `RESCUER_EVENTS_URL` the stream now says `source: "recorded"` ("Recorded · fork demo") instead of `fixture`, and `/rescuers` aggregates the same events. The file is in the Vercel trace for `/api/rescues/stream` and `/rescuers` (checked in `.next/**/*.nft.json`). Only applies if `NEXT_PUBLIC_USE_FIXTURES` is unset on Vercel.
  - **`/spike` removed (c85d50a):** the S6 dev page is gone (404). `scripts/spike-rise.ts` stays as a CLI tool; `/api/phoenix/trader/[authority]` now has no caller in the UI (left in place).
- **Next:** OG image check on the deployed URL; copy review with Barış.
- **Blocked:** nothing.
- **Needs from others:**
  - **Selim / B (≈10 min, on a running fork, no wallet needed): the only missing proof of the Guard wiring.** In `web/`: `NEXT_PUBLIC_FORK_ENABLED=1 RPC_URL_FORK=http://127.0.0.1:8899 pnpm dev`. Fund the unprotected twin's wallet with ≥ 1 USDC on the fork first (`fundWallet` cheat), else the route stops at "USDC short" and skips the simulation. Then:
    ```bash
    curl -s localhost:3000/api/protect/build -H 'content-type: application/json' -d '{"network":"fork","action":"protect","owner":"<UNPROTECTED_TWIN_WALLET>","subaccountIndex":0,"escrowUsdc":1,"policy":{"mode":"Auto","minImprovement":50,"maxTotalBps":7500,"cooldownSlots":25,"maxSlippageBps":100,"bountyBase":"50000","bountyBps":10,"bountyCap":"5000000","ladder":[],"triggerScore":800,"targetScore":600,"maxStepBps":2500}}' | jq '{signable,blockers,err:.simulation.err}'
    curl -s localhost:3000/api/protect/build -H 'content-type: application/json' -d '{"network":"fork","action":"revoke","owner":"<PROTECTED_TWIN_WALLET>","subaccountIndex":0}' | jq '{signable,blockers,err:.simulation.err}'
    ```
    Pass = `signable: true`, `blockers: []`, `err: null` for both (simulation runs with `sigVerify: false`).
  - **Humans:** root README heading → PerpChute (outside D's lane). Paste `NEXT_PUBLIC_SITE_URL` + the `GUARD_PROGRAM_ID` comment change into `web/.env.example`.
- **Preview URL:** — (Barış creates the Vercel project)

## E — Web visuals (theme A "Dawn sky") · owner Barış
- **Branch:** `agent/e-ui`, PR for issue #28 (reskin) to main. D is paused for `web/` visuals while E runs.
- **Done:**
  - **Issue #28 reskin:** theme A tokens (night navy ground, white type, `#C3CEEE` body copy, `#8E9CC6` labels, `#B8CEFF` headline accent, `#5BE3A6` safe, orange `#FF6A1A` for brand and the primary action). Dawn glow on the `/` hero and behind the top of every inner page. Glass cards (`Card` and `.glass`), white secondary buttons, orange primary with white text, eyebrow pill. Geist kept.
  - **P-chute monogram:** in the header (centred, 3-column grid; on phones the logo stays centred and the wallet and network move into the menu), footer, rescue timeline, `app/icon.svg` and the OG image.
  - **Landing `/`:** centred hero ("Sleep through the crash. Wake up with your position."), 4-card stats strip (42.8% not liquidated within 4h, 2,771 replayed, $0.05 base bounty from the shared policy, 2 on-chain checks), then watchlist, recorded fork rescue, replay with the 2D gauge, how it works.
  - **3D cockpit removed** on Barış's call (no plane, no scroll tour). `components/cockpit/` deleted; three, @react-three/fiber, @react-three/drei and @types/three removed from `web/package.json` and the lockfile. `/` first load 107 kB.
  - **Copy:** replay badges read "Replay · …"; fork data reads "Recorded · fork demo"; no "Live · mainnet" next to replay or fork numbers; footer keeps the not-on-mainnet notice. The 12h figure comes from the replay summary (D-014), 33.2% only as fallback.
  - Typecheck, frozen-lockfile install and `next build` pass.
  - **Issue #35 P0:** shadow mode reads calmly when Phoenix or the risk engine is slow (notice instead of "engine offline", a real loading state, no "0 positions" when only on-chain margin came back); `/replay` cards show median position kept; negative Saved on prevented rows is muted with a † note; no sideways scroll at 375.
- **Next:** test on a real phone. White on orange (`btn-primary`) is about 2.9:1 contrast, as the issue specifies; text is weight 600.
- **Note (lib, D's lane):** after the local Risk API was stopped, `/` kept showing the last live response labelled live for 30 s+ (likely Next's fetch cache keeping the stale entry when revalidation fails; not confirmed); `getAtRisk` itself labels failures as fixture correctly.
- **Blocked:** —
- **Needs from others:**
  - **C (#35):** Risk API should cache Phoenix reads per trader (30–60 s), back off on 429 (honour `Retry-After`, 2–3 tries within ~3 s) and serve the last good σ/pLiq with a `stale` flag instead of a 503.
  - **lib owner (#35):** `web/lib/traderView.ts` calls Phoenix REST directly and falls back to Hawkeye on 429; a short per-trader cache of the last good snapshot would keep positions and the plan on screen.
  - **Barış:** the Risk API behind Vercel's `RISK_API_URL` needs a watchlist (`RIPCORD_WATCHLIST` or C's `RIPCORD_WATCHLIST_REFS` secret). Until then the watchlist is empty and the hero numbers come from the replay.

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
