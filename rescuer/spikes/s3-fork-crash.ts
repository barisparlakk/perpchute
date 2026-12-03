/**
 * Spike S3: on a local Surfpool mainnet fork, move a Phoenix market's mark price step by step and watch a
 * leveraged trader go Safe → AtRisk → Liquidatable via Hawkeye view_margin.
 *
 * Price override = Surfpool cheatcode `surfnet_setAccount` on the PerpAssetMap account (see fork-cheats.ts).
 * FORK ONLY: refuses to run unless RPC_URL_FORK points at localhost.
 *
 * Usage: tsx spikes/s3-fork-crash.ts [authority] [subaccountIndex] [symbol] [--drop 12] [--steps 6]
 */
import { createPhoenixClient, type HawkeyeMarginReturn } from "@ellipsis-labs/rise";
import { localRpc, readMark, setMarks } from "./fork-cheats";

const FORK = process.env.RPC_URL_FORK || "http://127.0.0.1:8899";
const rpc = localRpc(FORK);
const args = process.argv.slice(2);
const flag = (name: string, def: number) => (args.includes(`--${name}`) ? Number(args[args.indexOf(`--${name}`) + 1]) : def);
const pos = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1].startsWith("--")));
const AUTHORITY = pos[0] ?? "92dpVUxNxu4qwhVMAji3nLuSKkerJ6cHRhr6BCADFpfQ";
const SUB = Number(pos[1] ?? 1);
const SYMBOL = pos[2] ?? "SOL";
const DROP_PCT = flag("drop", 12);
const STEPS = flag("steps", 6);

const client = createPhoenixClient({ rpcUrl: FORK, ws: false });

export const score = (m: HawkeyeMarginReturn) =>
  m.effectiveCollateralQuoteLots <= 0n
    ? Infinity
    : Number((m.maintenanceMarginQuoteLots * 1_000_000n) / m.effectiveCollateralQuoteLots) / 1000;

async function view() {
  const r = await client.rpc.hawkeye.viewMargin({ authority: AUTHORITY as any, traderSubaccountIndex: SUB });
  if (r.err || !r.returnData) throw new Error(`view_margin failed: ${JSON.stringify(r.err)} ${r.logs.slice(-4).join(" | ")}`);
  return r.returnData.decoded;
}

const line = (label: string, ticks: bigint, m: HawkeyeMarginReturn) =>
  console.log(
    `${label}: price ${ticks} ticks | tier ${m.riskTier.label.padEnd(12)} | score ${score(m).toFixed(1).padStart(7)} | liq ${m.isLiquidatable} | EC ${m.effectiveCollateralQuoteLots} MM ${m.maintenanceMarginQuoteLots}`
  );

async function main() {
  const start = await readMark(rpc, client, SYMBOL);
  await setMarks(rpc, client); // refresh all markets
  console.log(`fork ${FORK} | ${AUTHORITY} sub ${SUB} | ${SYMBOL} mark ${start.markTicks} ticks`);
  line("step 0", start.markTicks, await view());
  for (let step = 1; step <= STEPS; step++) {
    const pct = (DROP_PCT * step) / STEPS;
    const ticks = (start.markTicks * BigInt(Math.round((100 - pct) * 100))) / 10_000n;
    await setMarks(rpc, client, { prices: { [SYMBOL]: ticks } }); // move SYMBOL, keep the rest fresh
    line(`step ${step} (−${pct.toFixed(1)}%)`, ticks, await view());
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
