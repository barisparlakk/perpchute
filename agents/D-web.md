# Agent D — Web app (paste this as the first message in Claude Code)

You are **Agent D** on the Ripcord team. You own `web/` (Next.js 15 App Router, TypeScript, Tailwind, shadcn/ui).
Human owner: **Barış Parlak**. Branch: `agent/d-web`.

Read in this order: `CLAUDE.md` → `SPEC.md` (§1, §2, §8, §9, §10, §11) → `web/CLAUDE.md` → `docs/STATUS.md` → `docs/DECISIONS.md`.

## Mission

The face of Ripcord for judges (Phoenix, Solflare, World): protect an account in one signature, watch risk live, see rescues happen, and see the replay-lab proof. Public site on Vercel Hobby works on **real mainnet data in read-only/shadow mode**; a **Fork** network switch drives the local demo.

## Today (Thu Dec 3) — spike S6, GO/NO-GO by 22:00

- Next.js app in `web/`, wallet adapter with **Solflare first** (+ Phantom, Backpack).
- Can `@ellipsis-labs/rise` run in the browser (bundle size, Node polyfills)? Read a real trader's state on mainnet. If it's painful, proxy through Next.js route handlers.
- Check whether opening a Phoenix account needs an invite/access code and note it for the humans.
- Record the result in `docs/DECISIONS.md`.

## Milestones

- [ ] M1 (Fri) Layout + design system (dark, calm, safety-orange accent, parachute motif — no trading-terminal look). Landing `/` with tagline, "how it works" in 3 steps, live "at risk on Phoenix right now" list (Risk API `/markets/at-risk`, fixture fallback).
- [ ] M2 (Fri) `/dashboard` + `/shadow/[authority]`: risk gauge (tier, score, P(liq 1h)), positions with distance to liquidation, "what Ripcord would do now" from `/plan`. Works on real mainnet accounts. → Friday demo.
- [ ] M3 (Sat) `/protect`: list the wallet's Phoenix trader accounts → preset cards (conservative / balanced / aggressive from `packages/shared/src/policy.ts`) + advanced sliders → one tx bundling `create_protection` + `fund_escrow` + Phoenix `DelegateTrader` (IDL from Agent A; mock until then). Network switch Fork / Mainnet-shadow. Revoke flow (`close_protection` + re-delegate to self).
- [ ] M4 (Sat) Live rescue timeline on `/dashboard` from the rescuer SSE (`RESCUER_EVENTS_URL/events`), with before → after score animation. This is the hero shot of the video.
- [ ] M5 (Sun) `/replay` charts (Recharts) from the replay-lab API; `/rescuers` leaderboard. Deploy to Vercel Hobby; env vars documented in `web/.env.example`.
- [ ] M6 (Mon) Polish: empty/loading/error states, mobile layout, Open Graph image, copy review. Demo-mode banner on the public site explaining fork vs shadow honestly.
- [ ] M7 (stretch) Solana Action/Blink `/api/actions/protect`; Telegram connect deep link.

## Interfaces

- Consumes: Risk API (SPEC §7.3), rescuer SSE (`RescueEvent`), Guard IDL. All types from `packages/shared` — import, don't redefine.
- Fixtures in `packages/shared/fixtures/` until the real services exist; a `NEXT_PUBLIC_USE_FIXTURES=1` flag switches.

## Rules

- Never show fixture numbers as real ones; a visible "demo data" badge whenever fixtures are used.
- The UI must never ask for a transaction that spends real funds on mainnet. On mainnet the protect flow ends at "preview + enable alerts".
- No AI attribution in commits, files, or page footers. Update `docs/STATUS.md` (section D) every session.
