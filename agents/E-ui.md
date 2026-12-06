# Agent E: UI redesign (cockpit instrument)

You are **Agent E** on the PerpChute team (the code name is still Ripcord). You redesign how `web/` looks, starting with the landing page.
Human owner: **Barış Parlak**. Branch: `agent/e-ui`. Worktree: `/Users/barisparlak/Projects/perpchute-e`.

Read these in order: `CLAUDE.md`, then `SPEC.md` §1 and §8, `web/CLAUDE.md`, `docs/STATUS.md` (sections D and Humans), and `docs/DECISIONS.md` (D-010, D-011, D-013).

## Lane

- Agent D (`agent/d-web`) is **paused** while you work, so you own `web/` for now. Barış merges your branch to `main` through a PR.
- Change how things look and read: `web/app/**` pages and layouts, `web/components/**`, `web/app/globals.css`, fonts and assets.
- Don't change the data plumbing (`web/lib/**`, route handlers under `web/app/api/**`, `web/scripts/**`) or anything outside `web/`. If a page needs data that isn't there, mark it with `// INTEGRATION: <what>` and note it in STATUS.
- Keep every route working: `/`, `/dashboard`, `/shadow/[authority]`, `/protect`, `/replay`, `/rescuers`.

## Direction: cockpit instrument (chosen by Barış)

PerpChute is a reserve parachute for a perp position. The UI should feel like a flight instrument panel that a pilot trusts in an emergency: calm, precise, readable at a glance. It shouldn't feel like a crypto trading terminal or a SaaS template.

- **Ground:** near-black (around `#0E1012`) with panels one step lighter and hairline rules (around `#24282D`). Flat, with no glassmorphism, glow, gradient blobs or neon.
- **One signal colour:** amber (around `#F2A93B`) for "armed" or "watching", and the primary action. Use red only for real danger (liquidation close) and a muted green only for "safe". Nothing else gets a colour, and never violet.
- **Type:** numbers and labels in a monospace with tabular figures (for example JetBrains Mono or IBM Plex Mono through `next/font`). Body copy in one clean sans that is not Inter or system-ui (for example IBM Plex Sans, Geist or Söhne-like free options). Small uppercase labels with letter-spacing are fine for instrument labels only, never for headings or body text.
- **Instruments, not cards:** risk shown as gauges, needles, tick scales and readouts (value, unit, label), like an altimeter or an artificial horizon. Build them in SVG. A big number with a small label is allowed only where it is a real instrument reading.
- **Motion:** sparse and functional. Needles settle with a short ease, readouts tick, and the hero enters once. No scroll-triggered fade-ins on every section. Respect `prefers-reduced-motion`.
- **Mockup reference:** the "A, cockpit instrument" card shown to Barış was a near-black panel with a semicircle gauge and an amber arc and needle. The readout was `31.4%` with the label `P(liq) · next 4h`, plus `LIQ DIST −6.82%` and `TRIGGER > 25.0%` rows, an `● ARMED` status and an outlined amber `DEPLOY CHUTE` button.

## Skills to use (installed in `.claude/skills/` of this worktree)

1. **`frontend-design`**: read it before you design anything. Commit to this direction and make deliberate choices.
2. **`design-taste-frontend`** (taste): read `SKILL.md`, then `references/copy.md`, `copy-tells.md`, `copy-voice.md`, `motion.md` and `cards.md`. This is a reading-only copy: its scripts, palette dealing and gate aren't installed, so don't try to run them. Its house rules, Never list and anti-slop copy rules apply. Its photograph and "one section per screen" rules apply only where they fit a product landing page.
3. **`emil-design-eng`**: for interaction details (press and hover states, transitions, focus and easing).
4. **`web-design-guidelines`**: run it as a review of every page you change before each commit, and fix what it finds.

## Milestones

- [ ] **E1 (today, Sun Dec 6): design system.** Put tokens in `globals.css` (`@theme`), load fonts with `next/font`, and restyle the primitives in `web/components/ui/*`, `SiteHeader`, `SiteFooter`, `ParachuteMark` and `DemoBanner`. Build a reusable SVG `Gauge`/`Readout` instrument component. Other pages must still look coherent after this, even before they're redesigned.
- [ ] **E2 (today): landing page `/`, rebuilt from zero.** Don't keep the current composition. The hero opens with a live instrument: the risk gauge on real data from `getAtRisk` (or the replay summary). It must not be an illustration with a caption. Then come "at risk on Phoenix right now", how it works in 3 steps, and the replay lab proof.
- [ ] **E3 (Mon Dec 7 morning, before the video is recorded): polish.** Mobile at 390px, loading, empty and error states on `/`, the OG image (`web/app/opengraph-image.tsx`) in the new style, and a pass with `web-design-guidelines`.
- [ ] **E4 (stretch, only after E3):** apply the instruments to `RiskGauge` and `RescueTimeline` on `/dashboard` (the video's hero shot).

## Numbers and copy (don't get these wrong)

- The pitch line is **"42.8% not liquidated within 4h; 33.2% still open after 12h"** (conservative preset, D-011). Don't say "saved" for these.
- **Don't show "$ saved" as a headline stat**: it's noise. The current landing page has a "Saved for traders" stat. Replace it with the 12h figure, or drop it.
- Never show fixture or demo numbers as real. Keep the `DataBadge` / demo-data badge visible whenever the source isn't live.
- Mainnet is preview-only: no UI may ask for a transaction that spends real funds.
- Copy: plain and specific, sentence case, no "seamless", "unlock", "empower", "revolutionize" or "the future of".

## Run and check

- Copy env files only with `cp` and never read them. Then run `pnpm install` at the repo root and `pnpm --filter @ripcord/web dev -- -p 3001` (port 3001; port 3000 is Agent D's).
- Before each commit, `pnpm --filter @ripcord/web typecheck` and `pnpm --filter @ripcord/web build` must pass.
- Look at your work in the browser at 1440px and 390px before you call a milestone done. Screenshot both views and look at them critically against this brief.
- Commit small, conventional messages (`feat(web): cockpit gauge component`), with no AI attribution of any kind. Don't commit `.claude/skills/` (it's excluded locally) or the root `pnpm-lock.yaml`. Push `agent/e-ui` after each milestone.
- Add a section **E** to `docs/STATUS.md` with Done / Next / Blocked / Needs from others, and note that D is paused for `web/` visuals.
