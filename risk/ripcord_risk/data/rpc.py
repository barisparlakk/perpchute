"""Minimal read-only Solana JSON-RPC client.

The RPC URL carries an API key (Helius), so errors here never include the URL or the httpx
exception text (which embeds it), and nothing about the request is cached or logged.
"""

from __future__ import annotations

import time
from typing import Any

import httpx

from ..config import rpc_url


class RpcUnavailable(RuntimeError):
    """RPC failed. Message is safe to log (no URL)."""


class RpcClient:
    def __init__(self, url: str | None = None, timeout: float = 20.0, retries: int = 4):
        url = url or rpc_url()
        if not url:
            raise RpcUnavailable("RPC_URL_MAINNET is not set")
        self._url = url
        self._retries = retries
        self._http = httpx.Client(timeout=timeout)
        self._id = 0

    def close(self) -> None:
        self._http.close()

    def call(self, method: str, params: list[Any]) -> Any:
        last = "unknown error"
        for attempt in range(self._retries):
            self._id += 1
            try:
                r = self._http.post(
                    self._url,
                    json={"jsonrpc": "2.0", "id": self._id, "method": method, "params": params},
                )
            except httpx.HTTPError as e:
                last = type(e).__name__  # not str(e): it contains the URL
                time.sleep(min(0.5 * 2**attempt, 8.0))
                continue
            if r.status_code == 429 or r.status_code >= 500:
                last = f"HTTP {r.status_code}"
                time.sleep(min(1.0 * 2**attempt, 8.0))
                continue
            if r.status_code >= 400:
                raise RpcUnavailable(f"{method}: HTTP {r.status_code}")
            body = r.json()
            if "error" in body:
                raise RpcUnavailable(f"{method}: {body['error'].get('message', 'rpc error')}")
            return body.get("result")
        raise RpcUnavailable(f"{method} failed after {self._retries} tries: {last}")

    def get_transaction(self, signature: str) -> dict | None:
        return self.call(
            "getTransaction",
            [
                signature,
                {
                    "encoding": "jsonParsed",
                    "maxSupportedTransactionVersion": 0,
                    "commitment": "confirmed",
                },
            ],
        )

    def get_account_info(self, pubkey: str) -> dict | None:
        return self.call("getAccountInfo", [pubkey, {"encoding": "base64"}])
