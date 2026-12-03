// S6 spike: read a real Phoenix trader's state from Node with Rise (HTTP only).
// Usage: pnpm spike:rise <authority>   (loads ../.env if present; never prints it)
import { createPhoenixClient } from "@ellipsis-labs/rise";

const authority = process.argv[2];
const client = createPhoenixClient({
  apiUrl: process.env.PHOENIX_API_URL || "https://perp-api.phoenix.trade",
  rpcUrl: process.env.RPC_URL_MAINNET || undefined,
  ws: false,
});

const t0 = Date.now();
const markets = await client.api.markets().getMarkets();
console.log(`markets: ${markets.length} in ${Date.now() - t0} ms ->`, markets.slice(0, 5).map((m) => m.symbol));

if (authority) {
  const t1 = Date.now();
  const state = await client.api.traders().getTraderStateSnapshot(authority, { traderPdaIndex: 0 });
  console.log(`trader state in ${Date.now() - t1} ms, slot ${state.slot}`);
  console.log(JSON.stringify(state.snapshot, null, 2).slice(0, 4000));
  const wl = await client.api.invite().checkWallet(authority);
  console.log("invite/check:", wl);
}
