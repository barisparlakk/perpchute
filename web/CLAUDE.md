# web/ — Agent D only

Next.js 15 App Router, TS, Tailwind, shadcn/ui, Solana wallet adapter (Solflare first), Recharts. Spec: SPEC §8. Prompt: `agents/D-web.md`.

- Import every cross-package type from `@ripcord/shared`. Don't redefine.
- `NEXT_PUBLIC_USE_FIXTURES=1` → read `packages/shared/fixtures/` and show a "demo data" badge.
- Network switch: `fork` (RPC_URL_FORK, real txs to local validator) / `mainnet` (read-only + simulate; never ask the user to sign a fund-moving tx).
- Server-only secrets stay in route handlers; only `NEXT_PUBLIC_*` reaches the browser.
- Deploy target: Vercel Hobby. Keep `web/.env.example` current.
