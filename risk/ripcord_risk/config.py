"""Environment loading. Reads `.env` (repo root, then risk/) into os.environ without overriding
variables that are already set, and never prints values. Secrets stay out of logs."""

from __future__ import annotations

import os
from pathlib import Path

RISK_DIR = Path(__file__).resolve().parents[1]
REPO_DIR = RISK_DIR.parent

_loaded = False


def _parse(path: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        line = line.removeprefix("export ")
        k, v = line.split("=", 1)
        v = v.strip()
        if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
            v = v[1:-1]
        out[k.strip()] = v
    return out


def load_env() -> None:
    global _loaded
    if _loaded:
        return
    _loaded = True
    for p in (REPO_DIR / ".env", RISK_DIR / ".env"):
        if p.is_file():
            for k, v in _parse(p).items():
                os.environ.setdefault(k, v)


def rpc_url() -> str | None:
    """Mainnet RPC for reads (Helius free tier). Never log this: the key is in the URL."""
    load_env()
    return os.environ.get("RPC_URL_MAINNET") or os.environ.get("RPC_URL")
