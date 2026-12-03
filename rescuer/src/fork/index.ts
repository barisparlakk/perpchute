/** Entry point for scripts/*.mts: they import only from here (dependencies resolve from rescuer/). */
import { createPhoenixClient, type PhoenixClient } from "@ellipsis-labs/rise";
export * from "./cheats";
export * from "./trader";
export { HawkeyeHealthSource } from "../phoenix/health";
export { Side } from "@ellipsis-labs/rise";

export function forkClient(rpcUrl: string): PhoenixClient {
  return createPhoenixClient({ rpcUrl, ws: false });
}
export * from "../executor/guard";
export { buildDelegateTraderIx } from "@ellipsis-labs/rise";
export { PRESETS } from "@ripcord/shared";
export type { PresetName } from "@ripcord/shared";
export { ForkExecutor } from "../executor/index";
export { localPlan } from "../planner/index";
