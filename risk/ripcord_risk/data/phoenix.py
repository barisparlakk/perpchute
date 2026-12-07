"""Phoenix REST client (read-only, public endpoints, no key).

Routes are copied from the Rise TS SDK source (`@ellipsis-labs/rise` 0.12.1, `src/api/**/client.ts`).
Verified against mainnet on 2026-12-03 (D-005, D-008): markets, market, market_stats, orderbook,
candles, trader_view, liquidation_history, market_fills. The others are SDK-source only.
See risk/DATA.md.

Every raw response is cached under risk/data/raw/ so a replay/report can be re-run offline and
reproduced byte-for-byte.
"""

from __future__ import annotations

import hashlib
import json
import os
import random
import time
from pathlib import Path
from typing import Any

import httpx

DEFAULT_API_URL = "https://perp-api.phoenix.trade"
RISK_DIR = Path(__file__).resolve().parents[2]
RAW_DIR = RISK_DIR / "data" / "raw"

# Phoenix Eternal program (Rise SDK src/core/constants.ts PHOENIX_PROGRAM_ADDRESS).
PHOENIX_PROGRAM_ID = "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih"


class PhoenixUnavailable(RuntimeError):
    """Upstream unreachable or returned an error; callers decide how to degrade."""


class PhoenixNotFound(PhoenixUnavailable):
    """HTTP 404: e.g. the wallet has no Phoenix trader account."""


class PhoenixRateLimited(PhoenixUnavailable):
    """HTTP 429 after every allowed retry."""


def retry_after_s(r: httpx.Response) -> float | None:
    """Retry-After in seconds (the delta-seconds form only; an HTTP date is ignored)."""
    v = r.headers.get("Retry-After")
    try:
        return max(0.0, float(v)) if v is not None else None
    except ValueError:
        return None


def api_url() -> str:
    return os.environ.get("PHOENIX_API_URL", DEFAULT_API_URL).rstrip("/")


def _cache_path(path: str, params: dict[str, Any] | None) -> Path:
    key = path + "?" + json.dumps(params or {}, sort_keys=True)
    h = hashlib.sha1(key.encode()).hexdigest()[:16]
    safe = path.strip("/").replace("/", "_")[:80]
    return RAW_DIR / f"{safe}__{h}.json"


class PhoenixClient:
    def __init__(
        self,
        base_url: str | None = None,
        timeout: float = 10.0,
        cache: bool = True,
        retries: int = 5,
        deadline_s: float | None = None,
        backoff_s: float = 1.0,
        transport: httpx.BaseTransport | None = None,
    ):
        """`retries` = attempts in total. `deadline_s`: never start a retry that would begin later
        than this many seconds after the first try (request path: the caller is a browser with
        an 8 s timeout). Backoff on 429/5xx: Retry-After if Phoenix sends it, else
        backoff_s·2^attempt, times a random 0.5–1.0 jitter so parallel requests spread out."""
        self.base_url = (base_url or api_url()).rstrip("/")
        self.cache = cache
        self.retries = retries
        self.deadline_s = deadline_s
        self.backoff_s = backoff_s
        self._http = httpx.Client(
            base_url=self.base_url,
            timeout=timeout,
            headers={"User-Agent": "ripcord-risk/0.1", "Accept": "application/json"},
            transport=transport,
        )

    def _wait(self, attempt: int, t0: float, hint: float | None = None) -> bool:
        """Sleep before the next attempt; False when no attempt is left or the deadline is hit."""
        if attempt + 1 >= self.retries:
            return False
        delay = hint if hint is not None else self.backoff_s * 2**attempt * random.uniform(0.5, 1.0)
        delay = min(delay, 8.0)
        if self.deadline_s is not None and time.monotonic() - t0 + delay > self.deadline_s:
            return False
        time.sleep(delay)
        return True

    def close(self) -> None:
        self._http.close()

    def get(self, path: str, params: dict[str, Any] | None = None) -> Any:
        params = {k: v for k, v in (params or {}).items() if v is not None}
        last_exc: Exception | None = None
        limited = False
        t0 = time.monotonic()
        for attempt in range(self.retries):
            try:
                r = self._http.get(path, params=params)
                if r.status_code == 429 or r.status_code >= 500:
                    limited = r.status_code == 429
                    last_exc = httpx.HTTPStatusError(
                        f"HTTP {r.status_code}", request=r.request, response=r
                    )
                    if not self._wait(attempt, t0, retry_after_s(r) if limited else None):
                        break
                    continue
                if r.status_code >= 400:
                    # 4xx is a request problem, retrying will not help.
                    exc = PhoenixNotFound if r.status_code == 404 else PhoenixUnavailable
                    raise exc(
                        f"GET {self.base_url}{path} → HTTP {r.status_code}: {r.text[:200]}"
                    )
                r.raise_for_status()
                data = r.json()
                if self.cache:
                    p = _cache_path(path, params)
                    p.parent.mkdir(parents=True, exist_ok=True)
                    p.write_text(
                        json.dumps(
                            {"path": path, "params": params, "fetchedAt": int(time.time() * 1000),
                             "data": data}
                        )
                    )
                return data
            except (httpx.HTTPError, ValueError) as e:
                # Connection resets / DNS hiccups were common from the dev network: back off.
                last_exc = e
                limited = False
                if not self._wait(attempt, t0):
                    break
        exc = PhoenixRateLimited if limited else PhoenixUnavailable
        raise exc(f"GET {self.base_url}{path} failed: {last_exc}")

    # --- exchange / markets -------------------------------------------------------------------
    def markets(self) -> Any:
        return self.get("/v1/view/exchange/markets")

    def market(self, symbol: str) -> Any:
        return self.get(f"/v1/view/exchange/market/{symbol}")

    def market_stats(self, symbol: str) -> Any:
        return self.get(f"/v1/market/{symbol}/stats")

    def orderbook(self, symbol: str) -> Any:
        return self.get(f"/v1/view/orderbook/{symbol}")

    # --- prices -------------------------------------------------------------------------------
    def candles(
        self,
        symbol: str,
        timeframe: str = "5m",
        start_time: int | None = None,
        end_time: int | None = None,
        limit: int | None = None,
    ) -> list[dict]:
        """GET /v1/candles/{symbol}. Server max limit 2500 (SDK docstring).

        startTime/endTime and candle `time` are unix ms (verified). More than 2500 bars in the
        range returns HTTP 400, so callers chunk long ranges.
        """
        return self.get(
            f"/v1/candles/{symbol}",
            {"timeframe": timeframe, "startTime": start_time, "endTime": end_time, "limit": limit},
        )

    def funding_rates(self, symbol: str) -> Any:
        return self.get(f"/v1/funding/{symbol}/rates")

    # --- traders ------------------------------------------------------------------------------
    def trader_view(self, trader_pda: str) -> dict:
        """GET /v1/view/trader/{traderPda} → TraderView (margins, riskTier, positions)."""
        return self.get(f"/v1/view/trader/{trader_pda}")

    def trader_state(self, authority: str, pda_index: int | None = None) -> dict:
        """GET /v1/trader/state/{authority} → raw lots/ticks snapshot (all subaccounts)."""
        return self.get(f"/v1/trader/state/{authority}", {"traderPdaIndex": pda_index})

    # --- history ------------------------------------------------------------------------------
    def liquidation_history(
        self,
        authority: str,
        pda_index: int | None = None,
        subaccount_index: int | None = None,
        symbol: str | None = None,
        limit: int = 100,
        cursor: str | None = None,
    ) -> dict:
        """GET /v1/users/{authority}/liquidation-history (per user; max 100/page, cursor)."""
        return self.get(
            f"/v1/users/{authority}/liquidation-history",
            {
                "pdaIndex": pda_index,
                "subaccountIndex": subaccount_index,
                "symbol": symbol,
                "limit": limit,
                "cursor": cursor,
            },
        )

    def market_fills(
        self,
        symbol: str,
        start_time: int | None = None,
        end_time: int | None = None,
        limit: int | None = None,
        cursor: str | None = None,
    ) -> dict:
        """GET /v1/trades/{symbol}/fills → {data: [MarketFillRecord], nextCursor, hasMore}.

        Each record has `instructionType` and `transactionSignature` — our candidate global feed of
        liquidations: filter instructionType == "LiquidateViaMarketOrder" (verified, D-005).
        No server-side instruction filter; limit is capped at 1000.
        """
        return self.get(
            f"/v1/trades/{symbol}/fills",
            {"startTime": start_time, "endTime": end_time, "limit": limit, "cursor": cursor},
        )

    def collateral_history(self, authority: str, limit: int = 100, cursor: str | None = None
                           ) -> Any:
        # `limit` is required (HTTP 400 "missing field `limit`" without it, verified).
        return self.get(f"/v1/trader/{authority}/collateral-history-v2",
                        {"limit": limit, "cursor": cursor})

    def order_history(self, authority: str, limit: int = 100, cursor: str | None = None) -> Any:
        return self.get(f"/v1/trader/{authority}/order-history", {"limit": limit, "cursor": cursor})


def trader_pda(authority: str, pda_index: int = 0, subaccount_index: int = 0) -> str:
    """Phoenix trader account PDA.

    Seeds (Rise SDK src/pdas.ts getPhoenixTraderSubaccountAddress):
        ["trader", authority(32 bytes), [pda_index u8], [subaccount_index u8]]
    """
    from .solana import find_program_address, pubkey_bytes

    pda, _bump = find_program_address(
        [b"trader", pubkey_bytes(authority), bytes([pda_index]), bytes([subaccount_index])],
        PHOENIX_PROGRAM_ID,
    )
    return pda
