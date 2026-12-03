"""Read-only snapshot of a local fork into tests/fixtures/fork/ (gitignored) for fork_snapshot.rs.

Copies the Phoenix and Hawkeye program binaries and, at one slot, the Guard Config and the one
Protection on the fork with its Phoenix trader and escrow, the SOL market's Phoenix accounts, the
USDC mint and the Clock and LastRestartSlot sysvars. Sends no transaction. Never copies a keypair.

Usage:  RPC_URL_FORK=http://127.0.0.1:8899 python3 scripts/snapshot_fork.py <PROTECTION> <CONFIG>
(getProgramAccounts is avoided: a fork proxies it upstream and gets rate-limited.)
"""
import argparse, base64, hashlib, json, os, sys, urllib.request

RPC = os.environ.get("RPC_URL_FORK", "http://127.0.0.1:8899")
GUARD = "B2MAoFHCwkEp2jDWYENfZzYZQ8pD15aqyr3GMNp33vx8"
PROGRAMS = {"phoenix": "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih", "hawkeye": "RiSeVw3ZjNfsaXPRb4mgaqYaEEt41pNNJoDvVh7pgQj"}
CLOCK = "SysvarC1ock11111111111111111111111111111111"
# Phoenix treats the exchange as active only while this equals GlobalConfiguration.acknowledged_restart_slot.
LAST_RESTART = "SysvarLastRestartS1ot1111111111111111111111"
USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
OUT = os.path.join(os.path.dirname(__file__), "..", "tests", "fixtures", "fork")
B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
# The SOL market's Phoenix accounts (mainnet addresses, mirrored by the fork). Each is checked
# against its Phoenix discriminant, sha256("account:<name>")[..8], before it is written.
MARKET = {
    "phoenix_global_config": ("2zskx2iyCvb6Stg7RBZkt1f6MrF4dpYtMG3yMvKwqtUZ", "global_configuration"),
    "perp_asset_map": ("2nHGAaEw3D5dd4hVueaUNoygkQFmoeKqRQWnSPqSMFUC", "perp_asset_map"),
    "orderbook": ("71Si24E4uc3oCaPbPZTozC1ptSNNqygjjebxSmErSsC2", "orderbook"),
    "spline_collection": ("EVhkquLbfm5rDRXtZu9FoyDSXX5mYq2EYU6yD8zfKEqM", "spline_collection"),
    "global_trader_index[0]": ("HCrPXLByGqRh2szQi3gj7oRdRVBNi1gccAyn4CQCT3HK", "global_trader_index"),
    "active_trader_buffer[0]": ("2U32rSzzrQS3eVmGHsnbw5kcqKF3wQXpHGd3hMq5YJok", "active_trader_buffer"),
}


def rpc(method, params):
    req = urllib.request.Request(RPC, json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(),
                                 {"content-type": "application/json"})
    r = json.load(urllib.request.urlopen(req, timeout=60))
    if "error" in r:
        raise SystemExit(f"{method}: {r['error']}")
    return r["result"]


def b58(b):
    n, s = int.from_bytes(b, "big"), ""
    while n:
        n, r = divmod(n, 58)
        s = B58[r] + s
    return "1" * (len(b) - len(b.lstrip(bytes(1)))) + s


def disc(name):
    return hashlib.sha256(f"account:{name}".encode()).digest()[:8]


def guard_accounts(protection, config):
    """(config, (protection, trader)), checked against the Guard's account discriminants."""
    res = rpc("getMultipleAccounts", [[protection, config], {"encoding": "base64"}])["value"]
    if None in res or any(v["owner"] != GUARD for v in res):
        raise SystemExit("protection/config missing or not owned by the Guard")
    p, c = (base64.b64decode(v["data"][0]) for v in res)
    if p[:8] != hashlib.sha256(b"account:Protection").digest()[:8] or c[:8] != hashlib.sha256(b"account:Config").digest()[:8]:
        raise SystemExit("not a Protection / Config")
    return config, (protection, b58(p[40:72]))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("protection", help="the Protection PDA to snapshot")
    ap.add_argument("config", help="the Guard Config PDA")
    args = ap.parse_args()
    config, (protection, trader) = guard_accounts(args.protection, args.config)
    roles = {config: "config", protection: "protection", trader: "trader", USDC: "usdc_mint", CLOCK: "clock",
             LAST_RESTART: "last_restart_slot"}
    for role, (k, _) in MARKET.items():
        roles[k] = role
    res = rpc("getMultipleAccounts", [list(roles), {"encoding": "base64"}])
    slot = res["context"]["slot"]
    escrow_owner = protection
    accounts = []
    for (k, role), v in zip(roles.items(), res["value"]):
        if v is None:
            raise SystemExit(f"missing {role} {k}")
        data = base64.b64decode(v["data"][0])
        want = MARKET.get(role, (None, "trader" if role == "trader" else None))[1]
        if want and data[:8] != disc(want):
            raise SystemExit(f"{role} {k} is not a Phoenix {want}")
        accounts.append({"pubkey": k, "role": role, "owner": v["owner"], "lamports": v["lamports"], "data": v["data"][0]})
    # The Protection's USDC escrow (its ATA) at the same slot.
    tok = rpc("getTokenAccountsByOwner", [escrow_owner, {"mint": USDC}, {"encoding": "base64"}])["value"]
    for t in tok:
        accounts.append({"pubkey": t["pubkey"], "role": "escrow", "owner": t["account"]["owner"],
                         "lamports": t["account"]["lamports"], "data": t["account"]["data"][0]})
    os.makedirs(OUT, exist_ok=True)
    for name, pid in PROGRAMS.items():
        prog = base64.b64decode(rpc("getAccountInfo", [pid, {"encoding": "base64"}])["value"]["data"][0])
        pd = b58(prog[4:36])
        elf = base64.b64decode(rpc("getAccountInfo", [pd, {"encoding": "base64"}])["value"]["data"][0])[45:]
        with open(os.path.join(OUT, f"{name}.so"), "wb") as f:
            f.write(elf)
        print(f"{name}: {len(elf)} bytes")
    manifest = {"rpc": RPC, "slot": slot, "accounts": accounts}
    with open(os.path.join(OUT, "manifest.json"), "w") as f:
        json.dump(manifest, f)
    print(f"slot {slot}: {len(accounts)} accounts")
    for a in accounts:
        print(f"  {a['role']:<26} {a['pubkey']}  {len(base64.b64decode(a['data']))} bytes")


if __name__ == "__main__":
    main()
