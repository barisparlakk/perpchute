import "server-only";
import { createPhoenixClient, type PhoenixClient } from "@ellipsis-labs/rise";
import { phoenixApiUrl, serverRpcUrl } from "./env";

let client: PhoenixClient | undefined;

/** Server-side Rise client: HTTP only, no WebSocket, no auth. */
export function phoenix(): PhoenixClient {
  client ??= createPhoenixClient({
    apiUrl: phoenixApiUrl(),
    rpcUrl: serverRpcUrl("mainnet"),
    ws: false,
  });
  return client;
}
