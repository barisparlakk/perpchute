/**
 * Fork-mode executor (SPEC §6, M4): plan step → Guard `rescue` tx → RescueEvent.
 * FORK ONLY: the rescuer key is a fork test key in .keys/ (never funded on a real cluster), and every RPC goes
 * through localRpc(), which refuses non-local hosts. Shadow mode never constructs this class.
 */
import { existsSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { buildSetComputeUnitLimitIx, type PhoenixClient } from "@ellipsis-labs/rise";
import type { Address } from "@solana/kit";
import type { RescueEvent, RescuePlan } from "@ripcord/shared";
import type { TraderHealth } from "../phoenix/health";
import { fromWireSymbol, toWireSymbol } from "../phoenix/symbols";
import { findMarket, readMark, type Rpc } from "../fork/cheats";
import { ORDER_CU, send, traderAccountOf, type ForkWallet } from "../fork/trader";
import { decodeProtection, fitWindow, guardErrorName, windowUsedBps, parseRescueExecuted, protectionPda, rescueIx, type PhoenixMarketAccounts, type ProtectionAccount } from "./guard";

export type ExecOutcome =
  | { status: "rescued"; event: RescueEvent; signature: string }
  | { status: "skipped"; reason: string }
  | { status: "failed"; reason: string; guardError: string | null };

export interface ExecutorDeps {
  rpc: Rpc;
  client: PhoenixClient;
  rescuer: ForkWallet;
  usdcMint: Address;
  /** While this file exists the fork mark keeper skips its ticks (D-203 PerpAssetMap race). */
  keeperPauseFile?: string;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
}

export class ForkExecutor {
  private inFlight = new Set<string>();
  constructor(private d: ExecutorDeps) {}

  async rescue(health: TraderHealth, plan: RescuePlan): Promise<ExecOutcome> {
    const step = plan.steps[0];
    if (!plan.needed || !step) return { status: "skipped", reason: "plan not needed" };
    if (step.kind !== "ReduceOnly") return { status: "skipped", reason: `${step.kind} not supported yet` }; // INTEGRATION: CancelRiskIncreasing
    const owner = health.trader.authority as Address;
    const trader = (await traderAccountOf(this.d.client, owner, health.trader.subaccountIndex)) as Address;
    const key = `${trader}`;
    if (this.inFlight.has(key)) return { status: "skipped", reason: "rescue already in flight" };
    this.inFlight.add(key);
    try {
      return await this.rescueOnce(health, step, owner, trader);
    } finally {
      this.inFlight.delete(key);
    }
  }

  private async rescueOnce(health: TraderHealth, step: RescuePlan["steps"][number], owner: Address, trader: Address): Promise<ExecOutcome> {
    const { rpc, client } = this.d;
    const prot = await this.protection(owner, trader);
    if (!prot) return { status: "skipped", reason: "trader has no Guard protection" };
    const p = prot.policy;
    if (!prot.active || p.mode === "Paused") return { status: "skipped", reason: "protection inactive or paused" };
    const slot = BigInt(await rpc<number>("getSlot", []));
    if (prot.lastRescueSlot > 0n && slot - prot.lastRescueSlot < BigInt(p.cooldownSlots)) {
      return { status: "skipped", reason: `cooldown: ${slot - prot.lastRescueSlot}/${p.cooldownSlots} slots` };
    }
    if (!(health.score >= p.triggerScore)) return { status: "skipped", reason: `score ${health.score.toFixed(0)} < on-chain trigger ${p.triggerScore}` };

    const symbol = fromWireSymbol(step.symbol);
    const pos = health.positions.find((x) => x.symbol === symbol);
    if (!pos || pos.baseLots === 0n) return { status: "skipped", reason: `no ${symbol} position` };
    const abs = pos.baseLots < 0n ? -pos.baseLots : pos.baseLots;
    const cap = (abs * BigInt(p.maxStepBps)) / 10_000n; // on-chain policy wins over the planner's preset
    let size = BigInt(step.sizeLots) < cap ? BigInt(step.sizeLots) : cap;
    if (size <= 0n) return { status: "skipped", reason: "size rounds to 0 under max_step_bps" };
    // Rolling window (Guard rules::apply_window): the steps' bps (rounded up) within WINDOW_SLOTS stay ≤ max_total_bps.
    // Fit the step into what is left instead of sending a tx the Guard rejects with WindowCapExceeded (D-208).
    const used = windowUsedBps(slot, prot);
    size = fitWindow(size, abs, used, p.maxTotalBps);
    if (size <= 0n) return { status: "skipped", reason: `window cap reached: ${used}/${p.maxTotalBps} bps reduced in this window` };

    // Limit price band: a long is closed by selling (worst = mark − band), a short by buying (worst = mark + band).
    const mark = await readMark(rpc, client, symbol);
    const band = (mark * BigInt(p.maxSlippageBps)) / 10_000n;
    const limit = pos.baseLots > 0n ? mark - band : mark + band;

    const market = await this.market(symbol);
    const { ix, protection } = await rescueIx(this.d.rescuer.address, owner, trader, this.d.usdcMint, market, { kind: "ReduceOnly", symbol, sizeLots: size, limitPriceTicks: limit });
    this.d.log?.("sending rescue", { trader, symbol, size: size.toString(), mark: mark.toString(), limit: limit.toString() });

    let signature: string;
    await this.pauseKeeper(true);
    try {
      ({ signature } = await send(rpc, [buildSetComputeUnitLimitIx(ORDER_CU), ix as any], this.d.rescuer, "rescue"));
    } catch (e) {
      const msg = (e as Error).message;
      return { status: "failed", reason: msg, guardError: guardErrorName(msg) };
    } finally {
      await this.pauseKeeper(false);
    }

    const tx = await rpc<any>("getTransaction", [signature, { encoding: "json", maxSupportedTransactionVersion: 0, commitment: "confirmed" }]);
    const ev = parseRescueExecuted(tx?.meta?.logMessages ?? []);
    if (!ev) return { status: "failed", reason: "rescue landed but no RescueExecuted event in logs", guardError: null };
    const event: RescueEvent = {
      id: randomUUID(),
      mode: "fork",
      trader: health.trader,
      protection,
      rescuer: this.d.rescuer.address,
      kind: ev.kind,
      symbol: toWireSymbol(ev.symbol),
      sizeLots: ev.sizeLots.toString(),
      preScore: ev.preScore,
      postScore: ev.postScore,
      preTier: ev.preTier,
      postTier: ev.postTier,
      bountyUsdcAtoms: ev.bounty.toString(),
      slot: Number(ev.slot),
      signature,
      ts: Date.now(),
    };
    return { status: "rescued", event, signature };
  }

  private async protection(owner: Address, trader: Address): Promise<ProtectionAccount | null> {
    const a = await this.d.rpc<any>("getAccountInfo", [await protectionPda(owner, trader), { encoding: "base64" }]);
    return a?.value ? decodeProtection(Buffer.from(a.value.data[0], "base64")) : null;
  }

  private async market(symbol: string): Promise<PhoenixMarketAccounts> {
    await this.d.client.exchange.ready();
    const snap: any = this.d.client.exchange.snapshot();
    const m = findMarket(snap, symbol);
    if (!m?.marketPubkey || !m?.splinePubkey) throw new Error(`market ${symbol} not in exchange snapshot`);
    return {
      perpAssetMap: snap.exchange.perpAssetMap,
      orderbook: m.marketPubkey,
      splineCollection: m.splinePubkey,
      globalTraderIndex: snap.exchange.globalTraderIndex,
      activeTraderBuffer: snap.exchange.activeTraderBuffer,
    };
  }

  private async pauseKeeper(on: boolean) {
    const f = this.d.keeperPauseFile;
    if (!f) return;
    if (on) {
      await writeFile(f, String(Date.now()));
      await new Promise((r) => setTimeout(r, 1500)); // let a keeper tick that already started finish its write
    }
    else if (existsSync(f)) await rm(f, { force: true });
  }
}
