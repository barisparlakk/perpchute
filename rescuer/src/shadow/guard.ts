/**
 * Shadow mode must be impossible to send (rescuer/CLAUDE.md). Two layers:
 *  1. `installSendGuard()` wraps globalThis.fetch — which the Rise SDK and our own RPC helper both use — and
 *     rejects any JSON-RPC request whose method can submit a transaction.
 *  2. `assertNoSigner()` refuses to start if any keypair source is configured for shadow mode.
 */
export const FORBIDDEN_RPC_METHODS = new Set([
  "sendTransaction",
  "sendRawTransaction",
  "sendAndConfirmTransaction",
  "requestAirdrop",
  "sendBundle",
]);

export class ShadowSendBlocked extends Error {
  constructor(method: string) {
    super(`shadow mode: RPC method "${method}" is blocked (shadow never sends)`);
    this.name = "ShadowSendBlocked";
  }
}

function rpcMethods(body: unknown): string[] {
  if (typeof body !== "string") return [];
  try {
    const parsed = JSON.parse(body);
    const items = Array.isArray(parsed) ? parsed : [parsed];
    return items.map((x) => (x && typeof x === "object" ? String((x as { method?: unknown }).method ?? "") : ""));
  } catch {
    // Not JSON: look for the method names textually so an odd encoding can't slip through.
    return [...FORBIDDEN_RPC_METHODS].filter((m) => body.includes(`"${m}"`));
  }
}

let installed = false;

export function installSendGuard(): void {
  if (installed) return;
  const original = globalThis.fetch;
  const guarded: typeof fetch = async (input, init) => {
    let body: unknown = init?.body;
    if (body === undefined && input instanceof Request) body = await input.clone().text();
    for (const m of rpcMethods(body)) if (FORBIDDEN_RPC_METHODS.has(m)) throw new ShadowSendBlocked(m);
    return original(input, init);
  };
  globalThis.fetch = guarded;
  installed = true;
}

export function isSendGuardInstalled(): boolean {
  return installed;
}

const SIGNER_ENV_KEYS = ["RESCUER_KEYPAIR", "RESCUER_KEYPAIR_PATH", "KEYPAIR", "ANCHOR_WALLET", "SOLANA_KEYPAIR", "PRIVATE_KEY"];

export function assertNoSigner(env: NodeJS.ProcessEnv = process.env): void {
  const present = SIGNER_ENV_KEYS.filter((k) => env[k]);
  if (present.length) {
    throw new Error(`shadow mode refuses to start with a signer configured (${present.join(", ")}); unset it`);
  }
}
